// PC ↔ phone pairing over the LAN (HTTPS, self-signed), sync both ways, revoke.
// Run against `npm start` (local mode). LAN_ORIGIN defaults to the first address the server printed.
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS || '/tmp';
const PC = 'http://localhost:8787/';
const log = (...a) => console.log(...a);
(async () => {
  // direct://: talk to the PC directly, like a phone on the same Wi-Fi would
  const browser = await chromium.launch({ args: ['--proxy-server=direct://', '--proxy-bypass-list=*'] });
  const errs = [];
  const pcCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pc = await pcCtx.newPage();
  pc.on('pageerror', (e) => errs.push('pc: ' + e.message));
  await pc.goto(PC);
  await pc.getByText('Explore with a sample wardrobe').click();
  await pc.waitForSelector('.hero-today', { timeout: 15000 });
  await pc.waitForTimeout(2500);
  log(
    'PC is owner:',
    await pc.evaluate(() =>
      fetch('./api/auth/me')
        .then((r) => r.json())
        .then((j) => j.kind),
    ),
  );
  log('PC home card:', await pc.locator('.nudge', { hasText: 'Use FITMIND on your phone' }).count());
  await pc.goto(PC + '#/connect');
  await pc.waitForSelector('.qr-box svg', { timeout: 10000 });
  await pc.screenshot({ path: `${SHOTS}/pair-pc.png` });
  const link = await pc.evaluate(() =>
    fetch('./api/local/pair-code', {
      method: 'POST',
      headers: { 'X-FitMind': '1', 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then((r) => r.json())
      .then((j) => j.urls[0]),
  );
  log('pair link:', link.replace(/code=\w+/, 'code=…').replace(/pin=[\w-]+/, 'pin=…'));

  const phoneCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ignoreHTTPSErrors: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
  });
  const phone = await phoneCtx.newPage();
  phone.on('pageerror', (e) => errs.push('phone: ' + e.message));
  await phone.goto(link);
  await phone.waitForTimeout(800);
  log('phone sees choices:', await phone.locator('.connect-option h3').allInnerTexts());
  await phone.screenshot({ path: `${SHOTS}/pair-phone.png` });
  await phone.getByRole('button', { name: 'Connect', exact: true }).click();
  await phone.waitForFunction(() => location.hash === '#/' || location.hash === '', null, { timeout: 15000 });
  await phone.waitForTimeout(3500);
  await phone.goto(link.split('#')[0] + '#/wardrobe');
  await phone.waitForTimeout(1500);
  log(
    'phone wardrobe (synced from PC):',
    await phone.locator('.wgrid .tile').count(),
    '| photos loaded:',
    await phone.locator('.wgrid .tile img').count(),
  );
  log('PC device list:', await pc.locator('.list-row .small').allInnerTexts());

  // Phone adds a piece → PC gets it
  await phone.goto(link.split('#')[0] + '#/wardrobe/add');
  await phone.waitForTimeout(400);
  await phone.getByRole('button', { name: /just type what it is/ }).click();
  await phone.locator('.identity input').fill('olive suede bomber jacket');
  await phone.getByRole('button', { name: 'Use', exact: true }).click();
  await phone.getByRole('button', { name: /to wardrobe/ }).click();
  await phone.waitForTimeout(3500);
  await pc.goto(PC + '#/wardrobe');
  await pc.waitForTimeout(500);
  await pc.evaluate(() => window.dispatchEvent(new Event('online')));
  await pc.waitForTimeout(3000);
  await pc.goto(PC + '#/wardrobe');
  await pc.waitForTimeout(800);
  log(
    'PC sees phone item:',
    await pc.locator('.wgrid .tile', { hasText: 'Olive suede bomber jacket' }).count(),
  );

  // Old code can't be reused; revoke the phone from the PC
  const reuse = await phone.evaluate(
    async (code) =>
      (
        await fetch('./api/pair', {
          method: 'POST',
          headers: { 'X-FitMind': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        })
      ).status,
    new URL(link.replace('#/pair', '/pair')).searchParams.get('code'),
  );
  log('reusing the QR code:', reuse);
  await pc.goto(PC + '#/connect');
  await pc.waitForTimeout(800);
  pc.on('dialog', (d) => d.accept());
  await pc.getByRole('button', { name: 'Disconnect' }).first().click();
  await pc.waitForTimeout(800);
  await phone.reload();
  await phone.waitForTimeout(2000);
  await phone.goto(link.split('#')[0] + '#/settings');
  await phone.waitForTimeout(800);
  log(
    'phone after revoke:',
    await phone
      .locator('.notice')
      .first()
      .innerText()
      .catch(() => 'none'),
  );
  log(
    'phone keeps its data:',
    await phone.evaluate(
      () =>
        new Promise((r) => {
          const q = indexedDB.open('fitmind');
          q.onsuccess = () => {
            const g = q.result.transaction('items').objectStore('items').count();
            g.onsuccess = () => r(g.result);
          };
        }),
    ),
  );
  log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await browser.close();
})().catch((e) => {
  console.error('FAILED', e.message);
  process.exit(1);
});
