// End-to-end journeys: photo upload, two-device sync, Gemini consent/cache/fallback, offline.
// NOTE: uses email accounts, so run the server with FITMIND_MODE=cloud for this journey.
// Run: node e2e/mock-gemini.cjs & GEMINI_BASE_URL=http://localhost:8799 FITMIND_DATA=$(mktemp -d) npm start & node e2e/journeys.cjs
const { chromium } = require('playwright');
const B = 'http://localhost:8787/';
const log = (...a) => console.log(...a);
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const mk = async () => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on(
      'console',
      (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()),
    );
    return [c, p];
  };

  // ---------- 1. Photo pipeline: a navy T-shape garment photographed on a grey floor
  const [c1, p1] = await mk();
  await p1.goto(B);
  await p1.waitForTimeout(500);
  const png = await p1.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 700;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 600, 700);
    g.addColorStop(0, '#d8d4cc');
    g.addColorStop(1, '#cfcac1');
    x.fillStyle = g;
    x.fillRect(0, 0, 600, 700);
    x.fillStyle = '#22304d';
    x.beginPath();
    x.moveTo(170, 120);
    x.lineTo(250, 90);
    x.quadraticCurveTo(300, 130, 350, 90);
    x.lineTo(430, 120);
    x.lineTo(540, 230);
    x.lineTo(470, 300);
    x.lineTo(430, 260);
    x.lineTo(430, 620);
    x.lineTo(170, 620);
    x.lineTo(170, 260);
    x.lineTo(130, 300);
    x.lineTo(60, 230);
    x.closePath();
    x.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  await p1.goto(B + '#/wardrobe/add');
  await p1.waitForTimeout(300);
  await p1
    .locator('input[type=file][multiple]')
    .setInputFiles({ name: 'IMG_0412.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await p1.waitForSelector('.draft', { timeout: 15000 });
  log(
    'recognised:',
    await p1.locator('.draft-name').innerText(),
    '|',
    await p1.locator('.draft-main .small.muted').first().innerText(),
  );
  await p1.screenshot({ path: (process.env.SHOTS || '/tmp') + '/upload-review.png', fullPage: true });
  await p1.getByRole('button', { name: /to wardrobe/ }).click();
  await p1.waitForTimeout(1200);
  log('wardrobe count after upload:', await p1.locator('.wgrid .tile').count());
  // load sample too
  await p1.goto(B);
  await p1.waitForTimeout(300);
  await p1.evaluate(() => (location.hash = '/settings'));
  await p1.waitForTimeout(300);
  await p1.getByRole('button', { name: 'Load', exact: true }).click();
  await p1.waitForTimeout(2500);

  // ---------- 2. Account + sync to a second device
  await p1.getByPlaceholder('Email').fill('e2e@example.com');
  await p1.getByPlaceholder('Password (8+ characters)').fill('a long password');
  await p1.getByRole('button', { name: 'Create account' }).click();
  await p1.waitForSelector('text=Signed in as', { timeout: 1 }).catch(() => {});
  await p1.waitForTimeout(4000);
  log('device A sync status:', await p1.locator('.setting .tiny').first().innerText());
  const [c2, p2] = await mk();
  await p2.goto(B + '#/settings');
  await p2.waitForTimeout(500);
  await p2.getByRole('tab', { name: 'Sign in' }).click();
  await p2.getByPlaceholder('Email').fill('e2e@example.com');
  await p2.getByPlaceholder('Password (8+ characters)').fill('a long password');
  await p2.locator('.card button.btn', { hasText: 'Sign in' }).click();
  await p2.waitForTimeout(4000);
  await p2.goto(B + '#/wardrobe');
  await p2.waitForTimeout(1500);
  log(
    'device B wardrobe count:',
    await p2.locator('.wgrid .tile').count(),
    '| images loaded:',
    await p2.locator('.wgrid .tile img').count(),
  );
  // Edit on B → appears on A
  await p2.goto(B + '#/item/sample-chinos-stone');
  await p2.waitForTimeout(500);
  await p2.fill('[id^=nm-]', 'Stone chinos (tailored)');
  await p2.getByRole('button', { name: 'Save changes' }).click();
  await p2.waitForTimeout(3000);
  await p1.evaluate(() => window.dispatchEvent(new Event('online')));
  await p1.waitForTimeout(2500);
  await p1.goto(B + '#/item/sample-chinos-stone');
  await p1.waitForTimeout(500);
  log('device A sees B edit:', await p1.inputValue('[id^=nm-]'));

  // ---------- 3. Gemini: fallback when not configured, then configure (mock) with consent
  await p1.goto(B + '#/guide');
  await p1.waitForTimeout(300);
  log(
    'gemini toggle disabled before setup:',
    await p1.locator('label:has-text("Use Gemini") input').isDisabled(),
  );
  await p1.goto(B + '#/settings/ai');
  await p1.waitForTimeout(600);
  await p1.getByPlaceholder('Paste your Gemini API key').fill('MOCK_KEY_for_local_testing_only_123456');
  await p1.getByRole('button', { name: 'Save', exact: true }).click();
  await p1.waitForTimeout(600);
  await p1.getByRole('button', { name: 'Test', exact: true }).click();
  await p1.waitForTimeout(800);
  log(
    'test result:',
    await p1
      .locator('text=Connected.')
      .first()
      .innerText()
      .catch(() => 'n/a'),
  );
  await p1.getByRole('switch', { name: 'Enable Gemini' }).click();
  await p1.waitForTimeout(600);
  log('status:', await p1.locator('.setting .pill').first().innerText());
  const keyInDom = await p1.evaluate(() => document.documentElement.outerHTML.includes('MOCK_KEY_for_local'));
  const keyInStorage = await p1.evaluate(async () => {
    const d = await new Promise((r) => {
      const q = indexedDB.open('fitmind');
      q.onsuccess = () => r(q.result);
    });
    const out = [];
    for (const s of d.objectStoreNames) {
      const all = await new Promise((r) => {
        const q = d.transaction(s).objectStore(s).getAll();
        q.onsuccess = () => r(q.result);
      });
      out.push(JSON.stringify(all));
    }
    return out.join('').includes('MOCK_KEY_for_local') || JSON.stringify(localStorage).includes('MOCK_KEY');
  });
  log('key leaked to DOM:', keyInDom, '| key in browser storage:', keyInStorage);
  await p1.screenshot({
    path: (process.env.SHOTS || '/tmp') + '/ai-settings-configured.png',
    fullPage: true,
  });
  await p1.goto(B + '#/guide');
  await p1.waitForTimeout(300);
  await p1.locator('label:has-text("Use Gemini") input').check();
  await p1.getByPlaceholder('Ask about your wardrobe…').fill('Is this jacket too warm?');
  await p1.getByRole('button', { name: 'Ask', exact: true }).click();
  await p1.waitForTimeout(500);
  log('consent dialog shown:', await p1.locator('[role=dialog]').isVisible());
  await p1.screenshot({ path: (process.env.SHOTS || '/tmp') + '/consent.png' });
  await p1.getByRole('button', { name: 'Use on-device instead' }).click();
  await p1.waitForTimeout(400);
  log(
    'declined → source:',
    await p1.locator('.msg.bot').last().locator('.badge-local, .badge-gemini').innerText(),
  );
  await p1.getByPlaceholder('Ask about your wardrobe…').fill('Is this jacket too warm?');
  await p1.getByRole('button', { name: 'Ask', exact: true }).click();
  await p1.waitForTimeout(400);
  await p1.getByRole('button', { name: 'Send to Gemini' }).click();
  await p1.waitForTimeout(1200);
  log('accepted →', (await p1.locator('.msg.bot').last().innerText()).replace(/\n/g, ' ').slice(0, 90));
  // Re-ask same → cached (no consent needed)
  await p1.getByPlaceholder('Ask about your wardrobe…').fill('Is this jacket too warm?');
  await p1.getByRole('button', { name: 'Ask', exact: true }).click();
  await p1.waitForTimeout(800);
  log(
    'repeat → dialog?',
    await p1.locator('[role=dialog]').isVisible(),
    '|',
    (await p1.locator('.msg.bot').last().innerText()).replace(/\n/g, ' ').slice(-30),
  );
  // Gemini outage → fallback to local, no broken screen
  await p1.evaluate(() =>
    fetch('/api/ai/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-FitMind': '1' },
      body: JSON.stringify({ model: 'does-not-exist-model' }),
    }),
  );
  // (mock ignores model; simulate outage by local-only toggle instead)
  await p1.goto(B + '#/settings/ai');
  await p1.waitForTimeout(400);
  await p1.getByRole('switch', { name: 'Local-only mode' }).click();
  await p1.waitForTimeout(300);
  await p1.goto(B + '#/guide');
  await p1.waitForTimeout(300);
  log(
    'local-only → gemini toggle disabled:',
    await p1.locator('label:has-text("Use Gemini") input').isDisabled(),
  );

  // ---------- 4. Offline: service worker serves the shell, data from IndexedDB
  await p2.goto(B);
  await p2.waitForTimeout(1500);
  await p2.reload();
  await p2.waitForTimeout(1500); // ensure SW controls the page
  log('SW controlling:', await p2.evaluate(() => !!navigator.serviceWorker.controller));
  await c2.setOffline(true);
  await p2.reload();
  await p2.waitForTimeout(1500);
  log(
    'offline pill:',
    await p2
      .locator('.pill.warn')
      .first()
      .innerText()
      .catch(() => 'missing'),
  );
  await p2.goto(B + '#/style');
  await p2.waitForTimeout(800);
  log('offline outfits generated:', await p2.locator('.outfit').count());
  await p2.goto(B + '#/wardrobe/add');
  await p2.waitForTimeout(300);
  await p2
    .locator('input[type=file][multiple]')
    .setInputFiles({ name: 'navy_knit.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await p2.waitForSelector('.draft', { timeout: 15000 });
  await p2.getByRole('button', { name: /to wardrobe/ }).click();
  await p2.waitForTimeout(1200);
  log('offline add → items:', await p2.locator('.wgrid .tile').count());
  await p2.screenshot({ path: (process.env.SHOTS || '/tmp') + '/offline-style.png' });
  await c2.setOffline(false);
  await p2.evaluate(() => window.dispatchEvent(new Event('online')));
  await p2.waitForTimeout(3500);
  await p1.reload();
  await p1.waitForTimeout(500);
  await p1.evaluate(() => window.dispatchEvent(new Event('online')));
  await p1.waitForTimeout(3000);
  await p1.goto(B + '#/wardrobe');
  await p1.waitForTimeout(800);
  log('device A after B came back online:', await p1.locator('.wgrid .tile').count());
  log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
})().catch((e) => {
  console.error('FAILED', e.message);
  process.exit(1);
});
