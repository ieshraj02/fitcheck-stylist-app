import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

// ---- mock Gemini ---------------------------------------------------------
let geminiMode = 'ok';
let geminiCalls = 0;
let lastKeyHeader = null;
const gemini = createServer((req, res) => {
  geminiCalls++;
  lastKeyHeader = req.headers['x-goog-api-key'];
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (geminiMode === 'quota') {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }));
    }
    if (req.url.startsWith('/models?')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-test',
              displayName: 'Gemini Test',
              supportedGenerationMethods: ['generateContent'],
            },
            { name: 'models/text-embedding', supportedGenerationMethods: ['embedContent'] },
          ],
        }),
      );
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: JSON.stringify({ answer: 'Wear the loafers.', itemIds: ['a'] }) }] } },
        ],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 },
      }),
    );
  });
});

let base, app, dataDir;
const jar = { cookie: '' };
async function call(path, { method = 'GET', body, raw, type, headers = {}, cookie = jar.cookie } = {}) {
  const h = { 'X-FitMind': '1', ...headers };
  if (cookie) h.Cookie = cookie;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (raw !== undefined) h['Content-Type'] = type;
  const res = await fetch(base + path, {
    method,
    headers: h,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const sc = res.headers.get('set-cookie');
  const ct = res.headers.get('content-type') ?? '';
  return {
    status: res.status,
    cookie: sc?.split(';')[0],
    json: ct.includes('json') ? await res.json() : null,
    res,
  };
}

before(async () => {
  await new Promise((r) => gemini.listen(0, r));
  process.env.GEMINI_BASE_URL = `http://localhost:${gemini.address().port}`;
  dataDir = mkdtempSync(join(tmpdir(), 'fitmind-'));
  const { createApp } = await import('../app.mjs');
  app = createApp({ dataDir, staticDir: null });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}/api`;
});
after(() => {
  app.server.close();
  gemini.close();
});

test('auth: register, me, wrong password, CSRF header required', async () => {
  const r = await call('/auth/register', {
    method: 'POST',
    body: { email: 'A@x.io', password: 'correct horse' },
  });
  assert.equal(r.status, 201);
  assert.match(r.res.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  jar.cookie = r.cookie;
  assert.equal((await call('/auth/me')).json.email, 'a@x.io');
  assert.equal(
    (await call('/auth/register', { method: 'POST', body: { email: 'a@x.io', password: 'correct horse' } }))
      .status,
    409,
  );
  assert.equal(
    (
      await call('/auth/login', {
        method: 'POST',
        body: { email: 'a@x.io', password: 'nope nope' },
        cookie: '',
      })
    ).status,
    401,
  );
  assert.equal(
    (await call('/auth/register', { method: 'POST', body: { email: 'b@x.io', password: 'short' } })).status,
    400,
  );
  const noHeader = await fetch(base + '/sync/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: jar.cookie },
    body: '{}',
  });
  assert.equal(noHeader.status, 403);
  assert.equal((await call('/sync/pull?since=0', { cookie: '' })).status, 401);
  // password is stored hashed
  const row = app.db.prepare('SELECT pass_hash FROM users').get();
  assert.notEqual(row.pass_hash, 'correct horse');
});

test('sync: last-writer-wins with conflicts returned, tombstones, cursor paging', async () => {
  const item = { id: 'i1', name: 'Navy knit', updatedAt: 1000, deviceId: 'dev-a' };
  let r = await call('/sync/push', { method: 'POST', body: { changes: [{ store: 'items', rec: item }] } });
  assert.deepEqual(r.json.conflicts, []);
  // Older write from another device loses and gets the server copy back
  r = await call('/sync/push', {
    method: 'POST',
    body: {
      changes: [{ store: 'items', rec: { ...item, name: 'stale', updatedAt: 900, deviceId: 'dev-b' } }],
    },
  });
  assert.equal(r.json.conflicts[0].rec.name, 'Navy knit');
  // Newer wins
  await call('/sync/push', {
    method: 'POST',
    body: {
      changes: [
        { store: 'items', rec: { ...item, name: 'Navy merino', updatedAt: 2000, deviceId: 'dev-b' } },
      ],
    },
  });
  // Tie broken deterministically by deviceId
  await call('/sync/push', {
    method: 'POST',
    body: {
      changes: [{ store: 'items', rec: { ...item, name: 'tie-z', updatedAt: 2000, deviceId: 'dev-z' } }],
    },
  });
  r = await call('/sync/pull?since=0');
  assert.equal(r.json.changes.length, 1);
  assert.equal(r.json.changes[0].rec.name, 'tie-z');
  const cursor = r.json.cursor;
  await call('/sync/push', {
    method: 'POST',
    body: {
      changes: [
        { store: 'items', rec: { ...item, deleted: true, updatedAt: 3000, deviceId: 'dev-a' } },
        { store: 'bogus', rec: { id: 'x', updatedAt: 1 } },
      ],
    },
  });
  r = await call(`/sync/pull?since=${cursor}`);
  assert.equal(r.json.changes.length, 1);
  assert.equal(r.json.changes[0].rec.deleted, true);
});

test('images: content-addressed, hash verified, private, SVG sandboxed', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const hash = createHash('sha256').update(svg).digest('hex');
  assert.equal(
    (await call(`/images/${'0'.repeat(64)}`, { method: 'PUT', raw: svg, type: 'image/svg+xml' })).status,
    400,
  );
  assert.equal((await call(`/images/${hash}`, { method: 'PUT', raw: svg, type: 'text/html' })).status, 415);
  assert.equal(
    (await call(`/images/${hash}`, { method: 'PUT', raw: svg, type: 'image/svg+xml' })).status,
    201,
  );
  const g = await call(`/images/${hash}`);
  assert.equal(g.status, 200);
  assert.match(g.res.headers.get('content-security-policy'), /sandbox/);
  // Another user can't read it
  const other = await call('/auth/register', {
    method: 'POST',
    body: { email: 'c@x.io', password: 'another pass' },
    cookie: '',
  });
  assert.equal((await call(`/images/${hash}`, { cookie: other.cookie })).status, 404);
});

test('gemini: key encrypted at rest, never returned; fallback-friendly errors; cache; daily limit', async () => {
  let s = (await call('/ai/status')).json;
  assert.equal(s.configured, false);
  // Cannot run or enable without a key
  assert.equal(
    (await call('/ai/run', { method: 'POST', body: { task: 'chat', input: {} } })).json.code,
    'not-configured',
  );
  assert.equal((await call('/ai/settings', { method: 'PUT', body: { enabled: true } })).status, 400);

  const KEY = 'AIzaSyTESTKEY_1234567890abcdefghijk';
  assert.equal((await call('/ai/key', { method: 'PUT', body: { key: 'bad key!' } })).status, 400);
  s = (await call('/ai/key', { method: 'PUT', body: { key: KEY } })).json;
  assert.equal(s.configured, true);
  assert.equal(s.enabled, false, 'Gemini must not activate automatically');
  assert.equal(s.keyHint, '…hijk');
  assert.ok(!JSON.stringify(s).includes(KEY));
  const stored = app.db.prepare('SELECT key_enc FROM ai_config').get().key_enc;
  assert.ok(!stored.includes(KEY), 'key must be encrypted at rest');
  for (const f of readdirSync(dataDir))
    if (f.endsWith('.db')) assert.ok(!readFileSync(join(dataDir, f)).includes(KEY));

  // Disabled: run refuses
  assert.equal(
    (await call('/ai/run', { method: 'POST', body: { task: 'chat', input: { question: 'q' } } })).json.code,
    'disabled',
  );

  const t = (await call('/ai/test', { method: 'POST', body: {} })).json;
  assert.equal(t.ok, true);
  assert.deepEqual(t.models, ['gemini-test']);
  assert.equal(lastKeyHeader, KEY, 'server sends key upstream in header');

  await call('/ai/settings', { method: 'PUT', body: { enabled: true, model: 'gemini-test', dailyLimit: 2 } });
  geminiCalls = 0;
  let r = await call('/ai/run', {
    method: 'POST',
    body: { task: 'chat', input: { question: 'what shoes?' } },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.answer, 'Wear the loafers.');
  assert.equal(r.json.cached, false);
  r = await call('/ai/run', { method: 'POST', body: { task: 'chat', input: { question: 'what shoes?' } } });
  assert.equal(r.json.cached, true);
  assert.equal(geminiCalls, 1, 'identical request served from cache');
  s = (await call('/ai/status')).json;
  assert.equal(s.today.requests, 1);
  assert.equal(s.today.inputTokens, 120);

  geminiMode = 'quota';
  r = await call('/ai/run', { method: 'POST', body: { task: 'chat', input: { question: 'other' } } });
  assert.equal(r.status, 429);
  assert.equal(r.json.code, 'quota');
  geminiMode = 'ok';
  await call('/ai/run', { method: 'POST', body: { task: 'chat', input: { question: 'second' } } });
  r = await call('/ai/run', { method: 'POST', body: { task: 'chat', input: { question: 'third' } } });
  assert.equal(r.json.code, 'limit');

  assert.equal(
    (await call('/ai/run', { method: 'POST', body: { task: 'evil', input: {} } })).json.code,
    'bad-task',
  );
  s = (await call('/ai/key', { method: 'DELETE' })).json;
  assert.equal(s.configured, false);
  assert.equal(s.enabled, false);
});
