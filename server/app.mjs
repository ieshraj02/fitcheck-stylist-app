// FITMIND server: authentication, sync, image storage, optional Gemini proxy,
// and static hosting of the built PWA. No runtime dependencies.

import { createServer } from 'node:http';
import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { existsSync, mkdirSync, writeFileSync, statSync, createReadStream } from 'node:fs';
import { join, extname, normalize, resolve } from 'node:path';
import { openDb } from './db.mjs';
import { hashPassword, verifyPassword, newToken, sha256, loadMasterKey, rateLimiter } from './security.mjs';
import { aiRoutes, GeminiError } from './gemini.mjs';
import { weatherRoutes, parseCoords, WeatherError } from './weather.mjs';
import { pairUrl, qrSvg } from './local.mjs';

const STORES = new Set(['items', 'outfits', 'calendar', 'wears', 'trips', 'challenges', 'profile']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);
const SESSION_DAYS = 30;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain',
};
const CSP = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

class HttpError extends Error {
  constructor(status, code, msg) {
    super(msg);
    this.status = status;
    this.code = code;
  }
}

/**
 * @param local  When set, this server runs on someone's own PC: requests from
 *               the PC itself are the owner; phones join only by QR pairing.
 *               { lanIps: () => string[], httpsPort: number, spkiPin: string, apkFile?: string }
 */
export function createApp({
  dataDir,
  staticDir,
  secureCookies = process.env.NODE_ENV === 'production',
  local = null,
}) {
  const db = openDb(dataDir);
  const master = loadMasterKey(dataDir);
  const imagesDir = join(dataDir, 'images');
  mkdirSync(imagesDir, { recursive: true });
  const ai = aiRoutes({ db, master });
  const weather = weatherRoutes();
  const weatherLimit = rateLimiter(120, 10 * 60 * 1000);
  const loginLimit = rateLimiter(10, 15 * 60 * 1000);
  const registerLimit = rateLimiter(5, 60 * 60 * 1000);
  const pairLimit = rateLimiter(10, 15 * 60 * 1000);
  // Apps allowed to call the API cross-origin (the Android app's WebView origin).
  const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);

  // In local mode the PC's own profile owns the data; created once, no password login.
  let ownerId = null;
  if (local) {
    ownerId = db.prepare("SELECT value FROM meta WHERE key = 'owner_user_id'").get()?.value ?? null;
    if (!ownerId || !db.prepare('SELECT 1 FROM users WHERE id = ?').get(ownerId)) {
      ownerId = randomUUID();
      db.prepare('INSERT INTO users (id, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?)').run(
        ownerId,
        `owner-${ownerId.slice(0, 8)}@this-pc`,
        randomBytes(64).toString('hex'),
        randomBytes(16).toString('hex'),
        Date.now(),
      );
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('owner_user_id', ?)").run(ownerId);
    }
  }
  const pcName = hostname().replace(/\.local$/i, '');
  const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  const hostOnly = (h = '') =>
    h
      .replace(/:\d+$/, '')
      .replace(/^\[|\]$/g, '')
      .toLowerCase();
  const allowedHosts = () =>
    new Set([
      'localhost',
      '127.0.0.1',
      '::1',
      pcName.toLowerCase(),
      `${pcName.toLowerCase()}.local`,
      ...(local?.lanIps() ?? []),
    ]);
  /** The PC's own browser: loopback connection, localhost Host, and same-origin (or no Origin). */
  const isOwnerRequest = (req) => {
    if (!local || !LOOPBACK.has(req.socket.remoteAddress ?? '')) return false;
    const host = req.headers.host ?? '';
    if (!['localhost', '127.0.0.1', '::1'].includes(hostOnly(host))) return false;
    const origin = req.headers.origin;
    return !origin || origin === `http://${host}` || origin === `https://${host}`;
  };

  // ------------------------------------------------------------------ helpers
  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(JSON.stringify(body));
  };
  const readBody = (req, limit) =>
    new Promise((resolveP, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new HttpError(413, 'too-large', 'Request too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolveP(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  const readJson = async (req, limit = 2_000_000) => {
    if (!(req.headers['content-type'] ?? '').includes('application/json'))
      throw new HttpError(415, 'bad-type', 'Expected JSON');
    try {
      return JSON.parse((await readBody(req, limit)).toString('utf8') || '{}');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, 'bad-json', 'Invalid JSON');
    }
  };
  const cookies = (req) =>
    Object.fromEntries(
      (req.headers.cookie ?? '')
        .split(';')
        .map((c) => c.trim().split('=').map(decodeURIComponent))
        .filter((p) => p[0]),
    );
  const sessionCookie = (token, maxAge) =>
    `fm_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;

  const userFrom = (req) => {
    // 1. Paired device (phone app or phone browser): bearer token, stored hashed
    const auth = req.headers.authorization ?? '';
    if (auth.startsWith('Bearer ')) {
      const d = db
        .prepare(
          'SELECT d.id, d.user_id, d.name, d.last_seen, u.email FROM devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ?',
        )
        .get(sha256(auth.slice(7).trim()));
      if (!d) return null; // a revoked or wrong token never falls back to other auth
      if (Date.now() - d.last_seen > 5 * 60000)
        db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), d.id);
      return { uid: d.user_id, email: d.email, kind: 'device', deviceId: d.id, deviceName: d.name };
    }
    // 2. Account session cookie (cloud deployments)
    const t = cookies(req).fm_session;
    if (t) {
      const row = db
        .prepare(
          'SELECT s.user_id, s.expires_at, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
        )
        .get(sha256(t));
      if (row && row.expires_at >= Date.now()) return { uid: row.user_id, email: row.email, kind: 'account' };
    }
    // 3. The PC's own browser in local mode
    if (isOwnerRequest(req)) return { uid: ownerId, email: `owner@${pcName}`, kind: 'owner' };
    return null;
  };
  const createSession = (uid) => {
    const token = newToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      sha256(token),
      uid,
      Date.now() + SESSION_DAYS * 86400000,
    );
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    return token;
  };
  const nextSeq = (uid) => {
    db.prepare(
      'INSERT INTO seqs (user_id, seq) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET seq = seq + 1',
    ).run(uid);
    return db.prepare('SELECT seq FROM seqs WHERE user_id = ?').get(uid).seq;
  };
  const validEmail = (e) => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

  // ------------------------------------------------------------------ routes
  async function handleApi(req, res, url) {
    const path = url.pathname.replace(/^\/api/, '');
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD' && req.headers['x-fitmind'] !== '1')
      throw new HttpError(403, 'csrf', 'Missing request header');
    const ip = req.socket.remoteAddress ?? 'unknown';

    if (path === '/health') return json(res, 200, { ok: true });

    // ---- weather & place proxies (no account needed; same-origin header required)
    if ((path === '/weather/met' || path === '/weather/place') && method === 'GET') {
      if (req.headers['x-fitmind'] !== '1') throw new HttpError(403, 'csrf', 'Missing request header');
      if (!weatherLimit(ip)) throw new HttpError(429, 'rate', 'Too many weather requests');
      const coords = parseCoords(url);
      const body = path === '/weather/met' ? await weather.met(coords) : await weather.place(coords);
      return json(res, 200, body, { 'Cache-Control': 'private, max-age=600' });
    }

    // ---- pairing a phone (local mode): one-time code from the PC's QR → device token
    if (path === '/pair' && method === 'POST') {
      if (!local) throw new HttpError(404, 'not-found', 'Not found');
      if (!pairLimit(ip)) throw new HttpError(429, 'rate', 'Too many attempts — wait 15 minutes');
      const { code, deviceName } = await readJson(req, 10_000);
      const norm = String(code ?? '')
        .toUpperCase()
        .replace(/[^A-Z2-7]/g, '');
      db.prepare('DELETE FROM pair_codes WHERE expires_at < ?').run(Date.now());
      const row = norm && db.prepare('SELECT user_id FROM pair_codes WHERE code_hash = ?').get(sha256(norm));
      if (!row)
        throw new HttpError(
          401,
          'bad-code',
          'That code has expired or was already used. Show a new one on your PC.',
        );
      db.prepare('DELETE FROM pair_codes WHERE code_hash = ?').run(sha256(norm)); // one-time
      const token = newToken();
      const id = randomUUID();
      const name =
        String(deviceName ?? 'Phone')
          .replace(/[^\p{L}\p{N} ._'-]/gu, '')
          .slice(0, 60) || 'Phone';
      db.prepare(
        'INSERT INTO devices (id, user_id, name, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, row.user_id, name, sha256(token), Date.now(), Date.now());
      return json(res, 201, { token, deviceId: id, pcName });
    }

    if (local && (path === '/auth/register' || path === '/auth/login') && !isOwnerRequest(req)) {
      // On someone's PC, nobody else on the Wi-Fi can create accounts or guess passwords.
      throw new HttpError(403, 'pair-instead', 'Scan the QR code on your PC to connect this device.');
    }

    if (path === '/auth/register' && method === 'POST') {
      if (!registerLimit(ip)) throw new HttpError(429, 'rate', 'Too many sign-ups, try later');
      const { email, password } = await readJson(req);
      if (!validEmail(email)) throw new HttpError(400, 'email', 'Enter a valid email');
      if (typeof password !== 'string' || password.length < 8 || password.length > 200)
        throw new HttpError(400, 'password', 'Password must be at least 8 characters');
      const e = email.toLowerCase();
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(e))
        throw new HttpError(409, 'exists', 'An account with that email already exists');
      const { hash, salt } = await hashPassword(password);
      const uid = randomUUID();
      db.prepare('INSERT INTO users (id, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?)').run(
        uid,
        e,
        hash,
        salt,
        Date.now(),
      );
      return json(
        res,
        201,
        { email: e },
        { 'Set-Cookie': sessionCookie(createSession(uid), SESSION_DAYS * 86400) },
      );
    }
    if (path === '/auth/login' && method === 'POST') {
      const { email, password } = await readJson(req);
      if (!loginLimit(`${ip}:${String(email).toLowerCase()}`))
        throw new HttpError(429, 'rate', 'Too many attempts, try again in 15 minutes');
      const row =
        validEmail(email) && db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
      // Always run scrypt so response timing doesn't reveal which emails exist
      const ok = await verifyPassword(
        String(password ?? ''),
        row?.salt ?? 'x'.repeat(32),
        row?.pass_hash ?? '00'.repeat(64),
      );
      if (!row || !ok) throw new HttpError(401, 'credentials', 'Email or password is incorrect');
      return json(
        res,
        200,
        { email: row.email },
        { 'Set-Cookie': sessionCookie(createSession(row.id), SESSION_DAYS * 86400) },
      );
    }
    if (path === '/auth/logout' && method === 'POST') {
      const t = cookies(req).fm_session;
      if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }
    if (path === '/auth/me' && method === 'GET') {
      const u = userFrom(req);
      if (!u && req.headers.authorization)
        throw new HttpError(401, 'revoked', 'This device is no longer connected');
      return json(res, 200, {
        email: u?.email ?? null,
        kind: u?.kind ?? null,
        localMode: !!local,
        pcName: local ? pcName : undefined,
        deviceName: u?.deviceName,
      });
    }

    // Everything below requires a session
    const user = userFrom(req);
    if (!user) throw new HttpError(401, 'auth', 'Not signed in');
    const { uid } = user;

    // ---- local mode: owner-only pairing screen & device management
    if (
      local &&
      (path === '/local/pair-code' || path === '/local/devices' || path.startsWith('/local/devices/'))
    ) {
      if (user.kind !== 'owner') throw new HttpError(403, 'owner-only', 'Only available on the PC itself');
      if (path === '/local/pair-code' && method === 'POST') {
        // 8 base32 chars (40 bits), single use, 10 minutes, attempts rate-limited
        const code = Array.from(randomBytes(8), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b & 31]).join('');
        const expiresAt = Date.now() + 10 * 60000;
        db.prepare('DELETE FROM pair_codes WHERE expires_at < ?').run(Date.now());
        db.prepare('INSERT INTO pair_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
          sha256(code),
          uid,
          expiresAt,
        );
        const ips = local.lanIps();
        const urls = ips.map((ipa) => pairUrl(ipa, local.httpsPort, code, local.spkiPin));
        return json(res, 201, {
          code,
          expiresAt,
          urls,
          qr: urls[0] ? await qrSvg(urls[0]) : null,
          pcName,
          pin: local.spkiPin,
          apk: !!(local.apkFile && existsSync(local.apkFile)),
        });
      }
      if (path === '/local/devices' && method === 'GET') {
        return json(res, 200, {
          devices: db
            .prepare(
              'SELECT id, name, created_at AS createdAt, last_seen AS lastSeen FROM devices WHERE user_id = ? ORDER BY created_at DESC',
            )
            .all(uid),
        });
      }
      const dm = path.match(/^\/local\/devices\/([\w-]{1,64})$/);
      if (dm && method === 'DELETE') {
        db.prepare('DELETE FROM devices WHERE id = ? AND user_id = ?').run(dm[1], uid);
        return json(res, 200, { ok: true });
      }
    }
    if (path === '/devices/self' && method === 'DELETE' && user.kind === 'device') {
      db.prepare('DELETE FROM devices WHERE id = ?').run(user.deviceId);
      return json(res, 200, { ok: true });
    }

    if (path === '/auth/account' && method === 'DELETE') {
      db.prepare('DELETE FROM records WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM images WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM ai_usage WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM ai_cache WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM seqs WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }

    // ---- sync
    if (path === '/sync/push' && method === 'POST') {
      const { changes } = await readJson(req, 8_000_000);
      if (!Array.isArray(changes) || changes.length > 500) throw new HttpError(400, 'bad', 'Invalid changes');
      const conflicts = [];
      const get = db.prepare(
        'SELECT data, updated_at, device_id FROM records WHERE user_id = ? AND store = ? AND id = ?',
      );
      const upsert =
        db.prepare(`INSERT INTO records (user_id, store, id, data, updated_at, device_id, seq) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, store, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, device_id = excluded.device_id, seq = excluded.seq`);
      db.exec('BEGIN');
      try {
        for (const c of changes) {
          const rec = c?.rec;
          if (
            !STORES.has(c?.store) ||
            !rec ||
            typeof rec.id !== 'string' ||
            rec.id.length > 200 ||
            !Number.isFinite(rec.updatedAt)
          )
            continue;
          const data = JSON.stringify(rec);
          if (data.length > 200_000) continue;
          const cur = get.get(uid, c.store, rec.id);
          const incomingNewer =
            !cur ||
            rec.updatedAt > cur.updated_at ||
            (rec.updatedAt === cur.updated_at && (rec.deviceId ?? '') > (cur.device_id ?? ''));
          if (incomingNewer)
            upsert.run(uid, c.store, rec.id, data, rec.updatedAt, rec.deviceId ?? null, nextSeq(uid));
          else if (cur.data !== data) conflicts.push({ store: c.store, rec: JSON.parse(cur.data) });
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return json(res, 200, { conflicts });
    }
    if (path === '/sync/pull' && method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? 0) || 0;
      const rows = db
        .prepare('SELECT store, data, seq FROM records WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 501')
        .all(uid, since);
      const more = rows.length > 500;
      const page = rows.slice(0, 500);
      return json(res, 200, {
        changes: page.map((r) => ({ store: r.store, rec: JSON.parse(r.data) })),
        cursor: page.length ? page[page.length - 1].seq : since,
        more,
      });
    }

    // ---- images (content-addressed)
    const im = path.match(/^\/images\/([0-9a-f]{64})$/);
    if (im) {
      const hash = im[1];
      const dir = join(imagesDir, uid);
      const file = join(dir, hash);
      if (method === 'PUT') {
        const mime = (req.headers['content-type'] ?? '').split(';')[0];
        if (!IMAGE_TYPES.has(mime)) throw new HttpError(415, 'bad-type', 'Unsupported image type');
        const buf = await readBody(req, 12_000_000);
        if (createHash('sha256').update(buf).digest('hex') !== hash)
          throw new HttpError(400, 'hash', 'Content does not match hash');
        const count = db.prepare('SELECT COUNT(*) n FROM images WHERE user_id = ?').get(uid).n;
        if (count > 5000) throw new HttpError(507, 'quota', 'Image storage limit reached');
        mkdirSync(dir, { recursive: true });
        if (!existsSync(file)) writeFileSync(file, buf);
        db.prepare(
          'INSERT OR IGNORE INTO images (user_id, hash, mime, size, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(uid, hash, mime, buf.length, Date.now());
        return json(res, 201, { ok: true });
      }
      if (method === 'GET') {
        const row = db.prepare('SELECT mime FROM images WHERE user_id = ? AND hash = ?').get(uid, hash);
        if (!row || !existsSync(file)) throw new HttpError(404, 'missing', 'Not found');
        res.writeHead(200, {
          'Content-Type': row.mime,
          'Cache-Control': 'private, max-age=31536000, immutable',
          // User-supplied SVG must never run script on our origin
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          'X-Content-Type-Options': 'nosniff',
        });
        return createReadStream(file).pipe(res);
      }
    }

    // ---- Gemini (optional module)
    if (path.startsWith('/ai/')) {
      const ctx = {
        uid,
        body: method === 'GET' || method === 'DELETE' ? {} : await readJson(req, 6_000_000),
      };
      const routes = {
        'GET /ai/status': ai.status,
        'PUT /ai/key': ai.saveKey,
        'DELETE /ai/key': ai.removeKey,
        'PUT /ai/settings': ai.updateSettings,
        'POST /ai/test': ai.test,
        'GET /ai/models': ai.models,
        'POST /ai/run': ai.run,
      };
      const fn = routes[`${method} ${path}`];
      if (fn) return json(res, 200, await fn(ctx));
    }

    throw new HttpError(404, 'not-found', 'Not found');
  }

  function serveStatic(req, res, url) {
    if (!staticDir || !existsSync(staticDir)) {
      res.writeHead(404);
      return res.end('Client not built. Run: npm run build');
    }
    const root = resolve(staticDir);
    const p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = resolve(join(root, p));
    if (!file.startsWith(root)) {
      res.writeHead(403);
      return res.end();
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html'); // SPA fallback
    const ext = extname(file);
    const immutable = file.includes(`${root}/assets/`);
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(ext === '.html' && { 'Content-Security-Policy': CSP }),
      ...(file.endsWith('sw.js') && { 'Service-Worker-Allowed': '/' }),
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  }

  const handler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    const url = new URL(req.url, 'http://localhost');
    try {
      // DNS-rebinding protection: only answer to names/addresses that are really this PC
      if (local && !allowedHosts().has(hostOnly(req.headers.host))) {
        res.writeHead(421, { 'Content-Type': 'text/plain' });
        return res.end('Unknown host');
      }
      if (url.pathname.startsWith('/api/')) {
        const origin = req.headers.origin;
        if (origin && APP_ORIGINS.has(origin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-FitMind');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
          res.setHeader('Access-Control-Max-Age', '600');
        }
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          return res.end();
        }
        await handleApi(req, res, url);
      } else if (local?.apkFile && url.pathname === '/download/fitmind.apk') {
        if (!existsSync(local.apkFile)) {
          res.writeHead(404);
          return res.end('The Android app has not been built on this PC yet.');
        }
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="FITMIND.apk"',
          'Cache-Control': 'no-cache',
          'Content-Length': statSync(local.apkFile).size,
        });
        createReadStream(local.apkFile).pipe(res);
      } else serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError || e instanceof GeminiError || e instanceof WeatherError)
        return json(res, e.status, { error: e.message, code: e.code });
      console.error(e);
      json(res, 500, { error: 'Internal error', code: 'internal' });
    }
  };
  const server = createServer(handler);
  return { server, handler, db, ownerId };
}
