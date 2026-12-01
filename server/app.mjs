// FITMIND server: authentication, sync, image storage, optional Gemini proxy,
// and static hosting of the built PWA. No runtime dependencies.

import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, statSync, createReadStream } from 'node:fs';
import { join, extname, normalize, resolve } from 'node:path';
import { openDb } from './db.mjs';
import { hashPassword, verifyPassword, newToken, sha256, loadMasterKey, rateLimiter } from './security.mjs';
import { aiRoutes, GeminiError } from './gemini.mjs';
import { weatherRoutes, parseCoords, WeatherError } from './weather.mjs';

const STORES = new Set(['items', 'outfits', 'calendar', 'wears', 'trips', 'challenges', 'profile']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']);
const SESSION_DAYS = 30;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain',
};
const CSP = [
  "default-src 'self'", "img-src 'self' blob: data:", "media-src 'self' blob:", "font-src 'self'",
  "style-src 'self' 'unsafe-inline'", "script-src 'self'", "worker-src 'self'", "manifest-src 'self'",
  "connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com",
  "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'",
].join('; ');

class HttpError extends Error { constructor(status, code, msg) { super(msg); this.status = status; this.code = code; } }

export function createApp({ dataDir, staticDir, secureCookies = process.env.NODE_ENV === 'production' }) {
  const db = openDb(dataDir);
  const master = loadMasterKey(dataDir);
  const imagesDir = join(dataDir, 'images');
  mkdirSync(imagesDir, { recursive: true });
  const ai = aiRoutes({ db, master });
  const weather = weatherRoutes();
  const weatherLimit = rateLimiter(120, 10 * 60 * 1000);
  const loginLimit = rateLimiter(10, 15 * 60 * 1000);
  const registerLimit = rateLimiter(5, 60 * 60 * 1000);

  // ------------------------------------------------------------------ helpers
  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  const readBody = (req, limit) => new Promise((resolveP, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'too-large', 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolveP(Buffer.concat(chunks)));
    req.on('error', reject);
  });
  const readJson = async (req, limit = 2_000_000) => {
    if (!(req.headers['content-type'] ?? '').includes('application/json')) throw new HttpError(415, 'bad-type', 'Expected JSON');
    try { return JSON.parse((await readBody(req, limit)).toString('utf8') || '{}'); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'bad-json', 'Invalid JSON'); }
  };
  const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter((p) => p[0]));
  const sessionCookie = (token, maxAge) => `fm_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;

  const userFrom = (req) => {
    const t = cookies(req).fm_session;
    if (!t) return null;
    const row = db.prepare('SELECT s.user_id, s.expires_at, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?').get(sha256(t));
    if (!row || row.expires_at < Date.now()) return null;
    return { uid: row.user_id, email: row.email };
  };
  const createSession = (uid) => {
    const token = newToken();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), uid, Date.now() + SESSION_DAYS * 86400000);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    return token;
  };
  const nextSeq = (uid) => {
    db.prepare('INSERT INTO seqs (user_id, seq) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET seq = seq + 1').run(uid);
    return db.prepare('SELECT seq FROM seqs WHERE user_id = ?').get(uid).seq;
  };
  const validEmail = (e) => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

  // ------------------------------------------------------------------ routes
  async function handleApi(req, res, url) {
    const path = url.pathname.replace(/^\/api/, '');
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD' && req.headers['x-fitmind'] !== '1') throw new HttpError(403, 'csrf', 'Missing request header');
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

    if (path === '/auth/register' && method === 'POST') {
      if (!registerLimit(ip)) throw new HttpError(429, 'rate', 'Too many sign-ups, try later');
      const { email, password } = await readJson(req);
      if (!validEmail(email)) throw new HttpError(400, 'email', 'Enter a valid email');
      if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'password', 'Password must be at least 8 characters');
      const e = email.toLowerCase();
      if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(e)) throw new HttpError(409, 'exists', 'An account with that email already exists');
      const { hash, salt } = await hashPassword(password);
      const uid = randomUUID();
      db.prepare('INSERT INTO users (id, email, pass_hash, salt, created_at) VALUES (?, ?, ?, ?, ?)').run(uid, e, hash, salt, Date.now());
      return json(res, 201, { email: e }, { 'Set-Cookie': sessionCookie(createSession(uid), SESSION_DAYS * 86400) });
    }
    if (path === '/auth/login' && method === 'POST') {
      const { email, password } = await readJson(req);
      if (!loginLimit(`${ip}:${String(email).toLowerCase()}`)) throw new HttpError(429, 'rate', 'Too many attempts, try again in 15 minutes');
      const row = validEmail(email) && db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
      // Always run scrypt so response timing doesn't reveal which emails exist
      const ok = await verifyPassword(String(password ?? ''), row?.salt ?? 'x'.repeat(32), row?.pass_hash ?? '00'.repeat(64));
      if (!row || !ok) throw new HttpError(401, 'credentials', 'Email or password is incorrect');
      return json(res, 200, { email: row.email }, { 'Set-Cookie': sessionCookie(createSession(row.id), SESSION_DAYS * 86400) });
    }
    if (path === '/auth/logout' && method === 'POST') {
      const t = cookies(req).fm_session;
      if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }
    if (path === '/auth/me' && method === 'GET') {
      const u = userFrom(req);
      return json(res, 200, { email: u?.email ?? null });
    }

    // Everything below requires a session
    const user = userFrom(req);
    if (!user) throw new HttpError(401, 'auth', 'Not signed in');
    const { uid } = user;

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
      const get = db.prepare('SELECT data, updated_at, device_id FROM records WHERE user_id = ? AND store = ? AND id = ?');
      const upsert = db.prepare(`INSERT INTO records (user_id, store, id, data, updated_at, device_id, seq) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, store, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, device_id = excluded.device_id, seq = excluded.seq`);
      db.exec('BEGIN');
      try {
        for (const c of changes) {
          const rec = c?.rec;
          if (!STORES.has(c?.store) || !rec || typeof rec.id !== 'string' || rec.id.length > 200 || !Number.isFinite(rec.updatedAt)) continue;
          const data = JSON.stringify(rec);
          if (data.length > 200_000) continue;
          const cur = get.get(uid, c.store, rec.id);
          const incomingNewer = !cur || rec.updatedAt > cur.updated_at || (rec.updatedAt === cur.updated_at && (rec.deviceId ?? '') > (cur.device_id ?? ''));
          if (incomingNewer) upsert.run(uid, c.store, rec.id, data, rec.updatedAt, rec.deviceId ?? null, nextSeq(uid));
          else if (cur.data !== data) conflicts.push({ store: c.store, rec: JSON.parse(cur.data) });
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return json(res, 200, { conflicts });
    }
    if (path === '/sync/pull' && method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? 0) || 0;
      const rows = db.prepare('SELECT store, data, seq FROM records WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT 501').all(uid, since);
      const more = rows.length > 500;
      const page = rows.slice(0, 500);
      return json(res, 200, { changes: page.map((r) => ({ store: r.store, rec: JSON.parse(r.data) })), cursor: page.length ? page[page.length - 1].seq : since, more });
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
        if (createHash('sha256').update(buf).digest('hex') !== hash) throw new HttpError(400, 'hash', 'Content does not match hash');
        const count = db.prepare('SELECT COUNT(*) n FROM images WHERE user_id = ?').get(uid).n;
        if (count > 5000) throw new HttpError(507, 'quota', 'Image storage limit reached');
        mkdirSync(dir, { recursive: true });
        if (!existsSync(file)) writeFileSync(file, buf);
        db.prepare('INSERT OR IGNORE INTO images (user_id, hash, mime, size, created_at) VALUES (?, ?, ?, ?, ?)').run(uid, hash, mime, buf.length, Date.now());
        return json(res, 201, { ok: true });
      }
      if (method === 'GET') {
        const row = db.prepare('SELECT mime FROM images WHERE user_id = ? AND hash = ?').get(uid, hash);
        if (!row || !existsSync(file)) throw new HttpError(404, 'missing', 'Not found');
        res.writeHead(200, {
          'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable',
          // User-supplied SVG must never run script on our origin
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff',
        });
        return createReadStream(file).pipe(res);
      }
    }

    // ---- Gemini (optional module)
    if (path.startsWith('/ai/')) {
      const ctx = { uid, body: method === 'GET' || method === 'DELETE' ? {} : await readJson(req, 6_000_000) };
      const routes = {
        'GET /ai/status': ai.status, 'PUT /ai/key': ai.saveKey, 'DELETE /ai/key': ai.removeKey, 'PUT /ai/settings': ai.updateSettings,
        'POST /ai/test': ai.test, 'GET /ai/models': ai.models, 'POST /ai/run': ai.run,
      };
      const fn = routes[`${method} ${path}`];
      if (fn) return json(res, 200, await fn(ctx));
    }

    throw new HttpError(404, 'not-found', 'Not found');
  }

  function serveStatic(req, res, url) {
    if (!staticDir || !existsSync(staticDir)) { res.writeHead(404); return res.end('Client not built. Run: npm run build'); }
    const root = resolve(staticDir);
    const p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = resolve(join(root, p));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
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

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError || e instanceof GeminiError || e instanceof WeatherError) return json(res, e.status, { error: e.message, code: e.code });
      console.error(e);
      json(res, 500, { error: 'Internal error', code: 'internal' });
    }
  });
  return { server, db };
}

