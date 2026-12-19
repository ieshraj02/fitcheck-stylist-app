import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const calls = [];
let metStatus = 200;
const upstream = createServer((req, res) => {
  calls.push({
    url: req.url,
    ua: req.headers['user-agent'],
    ims: req.headers['if-modified-since'],
    headers: req.headers,
  });
  if (req.url.startsWith('/met/compact')) {
    if (metStatus !== 200) {
      res.writeHead(metStatus);
      return res.end();
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      Expires: new Date(Date.now() + 60000).toUTCString(),
      'Last-Modified': 'Mon, 30 Nov 2026 10:00:00 GMT',
    });
    return res.end(
      JSON.stringify({
        type: 'Feature',
        properties: {
          meta: {},
          timeseries: [
            {
              time: '2026-11-30T10:00:00Z',
              data: {
                instant: { details: { air_temperature: 9.4, wind_speed: 3, relative_humidity: 80 } },
                next_1_hours: {
                  summary: { symbol_code: 'lightrain' },
                  details: { precipitation_amount: 0.4 },
                },
              },
            },
          ],
        },
      }),
    );
  }
  if (req.url.startsWith('/nom/reverse')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({
        name: 'x',
        address: { suburb: 'Shoreditch', city: 'London', country: 'United Kingdom', country_code: 'gb' },
      }),
    );
  }
  res.writeHead(404);
  res.end();
});

let base, app;
const get = (path, headers = { 'X-FitMind': '1' }) =>
  fetch(base + path, { headers }).then(async (r) => ({ status: r.status, json: await r.json() }));

before(async () => {
  await new Promise((r) => upstream.listen(0, r));
  const port = upstream.address().port;
  process.env.MET_BASE_URL = `http://localhost:${port}/met`;
  process.env.NOMINATIM_BASE_URL = `http://localhost:${port}/nom`;
  const { createApp } = await import('../app.mjs');
  app = createApp({ dataDir: mkdtempSync(join(tmpdir(), 'fm-wx-')), staticDir: null });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://localhost:${app.server.address().port}/api`;
});
after(() => {
  app.server.close();
  upstream.close();
});

test('MET proxy: rounds coordinates, identifies the app, caches until Expires', async () => {
  const r = await get('/weather/met?lat=51.507351&lon=-0.127758');
  assert.equal(r.status, 200);
  assert.equal(r.json.properties.timeseries[0].data.instant.details.air_temperature, 9.4);
  assert.equal(
    r.json.properties.timeseries[0].data.instant.details.relative_humidity,
    undefined,
    'only needed fields are passed on',
  );
  const metCall = calls.find((c) => c.url.startsWith('/met/'));
  assert.match(metCall.url, /lat=51\.51&lon=-0\.13$/, 'coordinates rounded to ~1 km');
  assert.match(metCall.ua, /^FITMIND\//);
  assert.equal(metCall.headers.cookie, undefined, 'no session or user data upstream');
  const n = calls.length;
  const again = await get('/weather/met?lat=51.509&lon=-0.131'); // same 1 km cell
  assert.equal(again.json.cached, true);
  assert.equal(calls.length, n, 'served from cache, no new upstream request');
});

test('MET proxy keeps serving the last forecast if MET is down', async () => {
  metStatus = 500;
  const r = await get('/weather/met?lat=51.51&lon=-0.13');
  assert.equal(r.status, 200);
  const fresh = await get('/weather/met?lat=10.5&lon=10.5');
  assert.equal(fresh.status, 502);
  metStatus = 200;
});

test('place lookup: friendly name, cached; requires header; validates input', async () => {
  const r = await get('/weather/place?lat=51.5245&lon=-0.0779');
  assert.equal(r.json.name, 'Shoreditch, London');
  assert.equal(r.json.countryCode, 'gb');
  const n = calls.length;
  assert.equal((await get('/weather/place?lat=51.52&lon=-0.08')).json.cached, true);
  assert.equal(calls.length, n);
  assert.equal((await get('/weather/place?lat=51.52&lon=-0.08', {})).status, 403);
  assert.equal((await get('/weather/met?lat=abc&lon=0')).status, 400);
  assert.equal((await get('/weather/met?lat=95&lon=0')).status, 400);
});
