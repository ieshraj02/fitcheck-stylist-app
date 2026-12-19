const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:8787/');
  await p.getByText('Explore with a sample wardrobe').click();
  await p.waitForSelector('.hero-today', { timeout: 15000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/t-home.png' });
  await p.goto('http://localhost:8787/#/today');
  await p.waitForTimeout(400);
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/t-mood.png', fullPage: true });
  await p.locator('.mood-card', { hasText: 'Relaxed' }).click();
  await p.waitForTimeout(500);
  const keys = new Set();
  const cur = async () =>
    await p
      .locator('.today-card .board img')
      .evaluateAll((els) => els.map((e) => e.getAttribute('alt')).join(' + '));
  keys.add(await cur());
  console.log('1:', await cur());
  for (let i = 0; i < 5; i++) {
    await p.getByRole('button', { name: 'Show me another →' }).click();
    await p.waitForTimeout(250);
    const k = await cur();
    keys.add(k);
    console.log(i + 2 + ':', k);
  }
  console.log('unique looks:', keys.size);
  await p.getByRole('button', { name: 'Too formal' }).click();
  await p.waitForTimeout(300);
  console.log('after too formal note:', await p.locator('.today-card .reasons li').first().innerText());
  await p.getByRole('button', { name: 'Not this piece…' }).click();
  await p.waitForTimeout(300);
  const piece = await p.locator('[role=dialog] .card .small').first().innerText();
  await p.locator('[role=dialog] .card').first().click();
  await p.waitForTimeout(300);
  console.log('skipped', piece, '→ still present?', (await cur()).includes(piece));
  console.log('asks:', await p.locator('.chip.on.sm').allInnerTexts());
  // swipe left
  const box = await p.locator('.today-card .board').boundingBox();
  await p.mouse.move(box.x + box.width - 20, box.y + 100);
  await p.mouse.down();
  await p.mouse.move(box.x + 20, box.y + 110, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  console.log('after swipe:', await p.locator('.today-card .small.muted').first().innerText());
  await p.getByRole('button', { name: 'Wear this' }).click();
  await p.waitForTimeout(400);
  console.log('worn:', await p.locator('.today-card .notice').innerText());
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/t-look.png', fullPage: true });
  console.log('errors:', errs.length ? errs : 'none');
  await b.close();
})();
