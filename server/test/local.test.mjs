import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, utimesSync } from 'node:fs';
import { X509Certificate, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { createApp } from '../app.mjs';
import { ensureTls } from '../local.mjs';
import { runMaintenance } from '../maintenance.mjs';

const LAN = '192.168.1.50';
let app, base, dataDir, port;
// node:http (not fetch) so we can set Host exactly as a phone on the Wi-Fi would
const req = (path, { method = 'GET', body, host, origin, token, header = true } = {}) =>
  new Promise((resolve, reject) => {
    const headers = {};
    if (header) headers['X-FitMind'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    headers.Host = host ?? `localhost:${port}`;
    if (origin) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        const ct = res.headers['content-type'] ?? '';
        resolve({
          status: res.statusCode,
          headers: { get: (k) => res.headers[k.toLowerCase()] ?? null },
          json: ct.includes('json') ? JSON.parse(data) : data,
        });
      });
    });
    r.on('error', reject);
    if (body !== undefined) r.write(JSON.stringify(body));
    r.end();
  });
const PHONE = `${LAN}:8443`; // a request arriving over Wi-Fi (not the PC's own browser)

before(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'fm-local-'));
  app = createApp({
    dataDir,
    staticDir: null,
    local: { lanIps: () => [LAN], httpsPort: 8443, spkiPin: 'PIN123' },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  port = app.server.address().port;
  base = `http://localhost:${port}`;
});
after(() => app.server.close());

test('the PC itself is the owner; phones are not, until paired', async () => {
  const me = await req('/api/auth/me');
  assert.equal(me.json.kind, 'owner');
  assert.equal(me.json.localMode, true);
  assert.equal((await req('/api/auth/me', { host: PHONE })).json.kind, null);
  // A website open in the PC's browser (different origin) is NOT the owner
  assert.equal((await req('/api/auth/me', { origin: 'https://evil.example' })).json.kind, null);
  assert.equal((await req('/api/sync/pull?since=0', { host: PHONE })).status, 401);
});

test('DNS-rebinding protection: unknown Host names are refused', async () => {
  const r = await req('/api/auth/me', { host: 'attacker.example:8787' });
  assert.equal(r.status, 421);
});

test('nobody on the Wi-Fi can create accounts or try passwords', async () => {
  const r = await req('/api/auth/register', {
    method: 'POST',
    body: { email: 'x@y.z', password: 'longenough' },
    host: PHONE,
  });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'pair-instead');
  assert.equal(
    (
      await req('/api/auth/login', {
        method: 'POST',
        body: { email: 'x@y.z', password: 'whatever1' },
        host: PHONE,
      })
    ).status,
    403,
  );
});

test('QR pairing: one-time code → device token; revocable', async () => {
  // Only the PC can create codes
  assert.equal((await req('/api/local/pair-code', { method: 'POST', body: {}, host: PHONE })).status, 401);
  const pc = await req('/api/local/pair-code', { method: 'POST', body: {} });
  assert.equal(pc.status, 201);
  assert.match(pc.json.code, /^[A-Z2-7]{8}$/);
  assert.match(
    pc.json.urls[0],
    new RegExp(`^https://${LAN.replace(/\./g, '\\.')}:8443/#/pair\\?code=${pc.json.code}&pin=PIN123$`),
  );
  assert.match(pc.json.qr, /^<svg/);

  const bad = await req('/api/pair', { method: 'POST', body: { code: 'AAAAAAAA' }, host: PHONE });
  assert.equal(bad.status, 401);
  const ok = await req('/api/pair', {
    method: 'POST',
    body: { code: pc.json.code.toLowerCase(), deviceName: 'Pixel <script>' },
    host: PHONE,
  });
  assert.equal(ok.status, 201);
  const token = ok.json.token;
  assert.ok(token.length >= 40);
  // Code is single-use
  assert.equal(
    (await req('/api/pair', { method: 'POST', body: { code: pc.json.code }, host: PHONE })).status,
    401,
  );
  // Token stored only as a hash
  const stored = app.db.prepare('SELECT token_hash, name FROM devices').get();
  assert.notEqual(stored.token_hash, token);
  assert.equal(stored.token_hash, createHash('sha256').update(token).digest('hex'));
  assert.equal(stored.name, 'Pixel script');

  // The phone now shares the PC's wardrobe
  await req('/api/sync/push', {
    method: 'POST',
    body: { changes: [{ store: 'items', rec: { id: 'pc-item', updatedAt: 1, name: 'From PC' } }] },
  });
  const pulled = await req('/api/sync/pull?since=0', { host: PHONE, token });
  assert.equal(pulled.status, 200);
  assert.equal(pulled.json.changes[0].rec.name, 'From PC');
  assert.equal((await req('/api/auth/me', { host: PHONE, token })).json.kind, 'device');

  // A phone can't manage devices or mint codes
  assert.equal(
    (await req('/api/local/pair-code', { method: 'POST', body: {}, host: PHONE, token })).status,
    403,
  );
  // Revoke from the PC → token stops working immediately, no fallback
  const list = await req('/api/local/devices');
  assert.equal(list.json.devices.length, 1);
  await req(`/api/local/devices/${list.json.devices[0].id}`, { method: 'DELETE' });
  assert.equal((await req('/api/sync/pull?since=0', { host: PHONE, token })).status, 401);
  assert.equal((await req('/api/auth/me', { host: PHONE, token })).status, 401);
});

test('CORS only for the Android app origin', async () => {
  const app1 = await req('/api/health', { origin: 'https://localhost', host: PHONE });
  assert.equal(app1.headers.get('access-control-allow-origin'), 'https://localhost');
  const evil = await req('/api/health', { origin: 'https://evil.example', host: PHONE });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const pre = await req('/api/pair', { method: 'OPTIONS', origin: 'https://localhost', host: PHONE });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
});

test('pairing attempts are rate-limited', async () => {
  let last;
  for (let i = 0; i < 12; i++)
    last = await req('/api/pair', { method: 'POST', body: { code: 'ZZZZZZZZ' }, host: PHONE });
  assert.equal(last.status, 429);
});

test('TLS: certificate covers the Wi-Fi address; key (and pin) survive address changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm-tls-'));
  const a = await ensureTls(dir, ['192.168.1.50']);
  const c1 = new X509Certificate(a.cert);
  assert.match(c1.subjectAltName, /IP Address:192\.168\.1\.50/);
  assert.match(c1.subjectAltName, /DNS:localhost/);
  const b = await ensureTls(dir, ['10.0.0.7']);
  const c2 = new X509Certificate(b.cert);
  assert.match(c2.subjectAltName, /IP Address:10\.0\.0\.7/);
  assert.notEqual(c1.fingerprint256, c2.fingerprint256, 'certificate re-issued');
  assert.equal(a.spkiPin, b.spkiPin, 'same key, same pin — paired phones keep trusting the PC');
  assert.equal(readFileSync(join(dir, 'tls', 'key.pem'), 'utf8').includes('PRIVATE KEY'), true);
  const same = await ensureTls(dir, ['10.0.0.7']);
  assert.equal(new X509Certificate(same.cert).fingerprint256, c2.fingerprint256, 'not re-issued needlessly');
});

test('maintenance deletes only what is useless', async () => {
  const uid = app.ownerId;
  const now = Date.now(),
    old = now - 40 * 86400000;
  const imgDir = join(dataDir, 'images', uid);
  mkdirSync(imgDir, { recursive: true });
  const keep = 'a'.repeat(64),
    orphan = 'b'.repeat(64),
    fresh = 'c'.repeat(64),
    stray = 'd'.repeat(64);
  for (const h of [keep, orphan, fresh, stray]) writeFileSync(join(imgDir, h), 'x'.repeat(100));
  utimesSync(join(imgDir, stray), new Date(old), new Date(old));
  const ins = app.db.prepare(
    'INSERT INTO images (user_id, hash, mime, size, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  ins.run(uid, keep, 'image/webp', 100, old);
  ins.run(uid, orphan, 'image/webp', 100, old);
  ins.run(uid, fresh, 'image/webp', 100, now);
  app.db
    .prepare(
      "INSERT INTO records (user_id, store, id, data, updated_at, device_id, seq) VALUES (?, 'items', 'i1', ?, ?, NULL, 1000)",
    )
    .run(uid, JSON.stringify({ id: 'i1', imageId: keep, updatedAt: now }), now);
  app.db
    .prepare(
      "INSERT INTO records (user_id, store, id, data, updated_at, device_id, seq) VALUES (?, 'items', 'gone', ?, ?, NULL, 1001)",
    )
    .run(
      uid,
      JSON.stringify({ id: 'gone', deleted: true, updatedAt: now - 100 * 86400000 }),
      now - 100 * 86400000,
    );
  app.db
    .prepare('INSERT INTO ai_cache (user_id, key, response, created_at) VALUES (?, ?, ?, ?)')
    .run(uid, 'old', '{}', old);
  app.db
    .prepare('INSERT INTO ai_cache (user_id, key, response, created_at) VALUES (?, ?, ?, ?)')
    .run(uid, 'new', '{}', now);
  const s = runMaintenance({ db: app.db, dataDir, now });
  assert.equal(s.images, 1);
  assert.equal(existsSync(join(imgDir, keep)), true, 'referenced photo kept');
  assert.equal(existsSync(join(imgDir, fresh)), true, 'recent photo kept (grace period)');
  assert.equal(existsSync(join(imgDir, orphan)), false, 'orphaned photo removed');
  assert.equal(existsSync(join(imgDir, stray)), false, 'stray file removed');
  assert.equal(s.aiCache, 1);
  assert.equal(s.tombstones, 1);
  assert.equal(
    app.db.prepare("SELECT COUNT(*) n FROM records WHERE id = 'i1'").get().n,
    1,
    'live data untouched',
  );
});
