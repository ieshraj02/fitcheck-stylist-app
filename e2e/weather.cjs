// Location-based weather journey. Run with the server pointed at e2e/mock-weather.cjs:
//   node e2e/mock-weather.cjs & MET_BASE_URL=http://localhost:8798/met NOMINATIM_BASE_URL=http://localhost:8798/nom npm start & node e2e/weather.cjs
const { chromium } = require('playwright');
const B = 'http://localhost:8787/';
const SHOTS = process.env.SHOTS || '/tmp';
const log = (...a) => console.log(...a);

// Open-Meteo is called from the browser: answer it with a realistic local-time payload
function openMeteoBody() {
  const t0 = new Date();
  t0.setUTCMinutes(0, 0, 0);
  t0.setUTCHours(0);
  const times = Array.from({ length: 48 }, (_, i) =>
    new Date(t0.getTime() + i * 3600000).toISOString().slice(0, 16),
  );
  const temp = (iso) => {
    const h = new Date(iso + ':00Z').getUTCHours();
    return 7.5 + 6.5 * Math.max(0, Math.sin(((h - 6) / 14) * Math.PI));
  };
  return JSON.stringify({
    timezone: 'Europe/London',
    utc_offset_seconds: 0,
    current: {
      temperature_2m: temp(new Date().toISOString().slice(0, 13) + ':00'),
      apparent_temperature: 6,
      weather_code: 3,
    },
    hourly: {
      time: times,
      temperature_2m: times.map(temp),
      apparent_temperature: times.map((t) => temp(t) - 2),
      precipitation_probability: times.map(() => 10),
      weather_code: times.map(() => 3),
    },
  });
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Europe/London',
    geolocation: { latitude: 51.52449, longitude: -0.07795, accuracy: 35 },
  });
  let omCalls = [];
  await ctx.route('https://api.open-meteo.com/**', (r) => {
    omCalls.push(r.request().url());
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: openMeteoBody(),
    });
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  let prompted = 0;
  // Count real geolocation requests (a browser prompt would appear for each when not granted)
  await p.addInitScript(() => {
    const g = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    navigator.geolocation.getCurrentPosition = (...a) => {
      window.__geoCalls = (window.__geoCalls || 0) + 1;
      return g(...a);
    };
  });

  await p.goto(B);
  await p.getByText('Explore with a sample wardrobe').click();
  await p.waitForSelector('.hero-today', { timeout: 15000 });
  await p.waitForTimeout(500);
  log(
    '1. first visit nudge:',
    await p
      .locator('.nudge', { hasNotText: 'Use FITMIND on your phone' })
      .locator('.small')
      .first()
      .innerText()
      .catch(() => 'none'),
    '| geolocation calls before asking:',
    await p.evaluate(() => window.__geoCalls || 0),
  );

  await p.getByRole('button', { name: 'Set up weather' }).click();
  await p.waitForTimeout(300);
  const explainer = await p.locator('[role=dialog]').innerText();
  log(
    '   explainer mentions two sources:',
    /two free weather services/.test(explainer),
    '| recommends always:',
    /Allow on every visit/.test(explainer),
    '| privacy:',
    /about 1 km/.test(explainer),
  );
  await p.screenshot({ path: `${SHOTS}/w-explainer.png` });

  // 2. User allows (Playwright grants = the browser prompt answered "Allow")
  await ctx.grantPermissions(['geolocation']);
  await p.getByRole('button', { name: /Allow location/ }).click();
  await p.waitForSelector('.weather-card .pill', { timeout: 15000 });
  await p.waitForTimeout(400);
  log('2. after allow:', (await p.locator('.weather-card').innerText()).replace(/\n/g, ' | '));
  log('   open-meteo coords rounded:', /latitude=51\.52&longitude=-0\.08/.test(omCalls[omCalls.length - 1]));
  await p.screenshot({ path: `${SHOTS}/w-home.png` });

  // 3. Next visit after "Allow this time": permission is back to prompt
  await ctx.clearPermissions();
  await p.reload();
  await p.waitForTimeout(1200);
  log(
    '3. next visit (allowed once):',
    await p
      .locator('.nudge', { hasNotText: 'Use FITMIND on your phone' })
      .locator('.small')
      .first()
      .innerText()
      .catch(() => 'none'),
    '| silent geolocation calls:',
    await p.evaluate(() => window.__geoCalls || 0),
  );
  log(
    '   still shows last known weather:',
    await p.locator('.weather-card .small.muted').first().innerText(),
  );
  await p.screenshot({ path: `${SHOTS}/w-once.png` });
  await p.getByRole('button', { name: /Update weather now/ }).click();
  await p.waitForTimeout(300);
  log('   sheet acknowledges once:', /Allow this time/.test(await p.locator('[role=dialog]').innerText()));
  await p.keyboard.press('Escape');

  // 4. "Allow on every visit": silent refresh, no nudge
  await ctx.grantPermissions(['geolocation']);
  omCalls = [];
  await p.reload();
  await p.waitForTimeout(1500);
  log(
    '4. always-allowed visit → location nudge:',
    await p.locator('.nudge', { hasNotText: 'Use FITMIND on your phone' }).count(),
    '| auto geolocation:',
    await p.evaluate(() => window.__geoCalls || 0),
    '| forecast refetched:',
    omCalls.length > 0,
  );

  // 5. Sources disagree / one source down
  await fetch('http://localhost:8798/mode?met=warm');
  await p.waitForTimeout(1200);
  await p.locator('.weather-card').click();
  await p.getByRole('button', { name: /Refresh/ }).click();
  await p.waitForTimeout(1500);
  log(
    '5. MET much warmer →',
    await p.locator('[role=dialog] .pill').first().innerText(),
    '|',
    await p
      .locator('[role=dialog] .tiny')
      .filter({ hasText: 'differ' })
      .innerText()
      .catch(() => ''),
  );
  await p.screenshot({ path: `${SHOTS}/w-disagree.png` });
  await fetch('http://localhost:8798/mode?met=down');
  await p.waitForTimeout(1200);
  await p.getByRole('button', { name: /Refresh/ }).click();
  await p.waitForTimeout(1500);
  log(
    '   MET down → still answers (server keeps MET’s last forecast):',
    await p.locator('[role=dialog] .pill').first().innerText(),
  );
  await fetch('http://localhost:8798/mode?met=ok');
  await p.keyboard.press('Escape');

  // 6. Blocked: the user said no in the browser prompt
  await ctx.clearPermissions();
  await p.reload();
  await p.waitForTimeout(800);
  await p.locator('.nudge', { hasNotText: 'Use FITMIND on your phone' }).getByRole('button').first().click();
  await p.waitForTimeout(200);
  await p.getByRole('button', { name: /Update my location|Allow location/ }).click();
  await p.waitForTimeout(800);
  const blocked = await p.locator('[role=dialog]').innerText();
  log(
    '6. denied →',
    /Location is blocked/.test(blocked),
    '| shows how to enable:',
    /Location/.test(blocked) && /Allow/.test(blocked),
  );
  await p.screenshot({ path: `${SHOTS}/w-denied.png` });
  // City still works
  log(
    '   outfits still generated:',
    await p
      .goto(B + '#/style')
      .then(() => p.waitForTimeout(600))
      .then(() => p.locator('.outfit').count()),
  );
  log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await browser.close();
})().catch((e) => {
  console.error('FAILED', e.message);
  process.exit(1);
});
