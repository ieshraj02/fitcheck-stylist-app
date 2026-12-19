const { chromium } = require('playwright');
const B = 'http://localhost:8787/';
// Draw a realistic phone photo of a garment in the page and return PNG base64
const makePhoto = (p, spec) =>
  p.evaluate((spec) => {
    const W = 900,
      H = 1100,
      c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d');
    // background
    if (spec.bg === 'wood') {
      for (let y = 0; y < H; y += 2) {
        const v = 150 + 25 * Math.sin(y / 23) + 10 * Math.sin(y / 5.3);
        x.fillStyle = `rgb(${v + 40},${v + 10},${v - 30})`;
        x.fillRect(0, y, W, 2);
      }
    } else {
      const g = x.createRadialGradient(W * 0.3, H * 0.2, 50, W * 0.5, H * 0.5, W);
      g.addColorStop(0, spec.bg[0]);
      g.addColorStop(1, spec.bg[1]);
      x.fillStyle = g;
      x.fillRect(0, 0, W, H);
    }
    const path = new Path2D(spec.path);
    // soft cast shadow
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.35)';
    x.shadowBlur = 40;
    x.shadowOffsetX = 24;
    x.shadowOffsetY = 26;
    x.fillStyle = spec.color;
    x.fill(path);
    x.restore();
    x.fillStyle = spec.color;
    x.fill(path);
    if (spec.stripes) {
      x.save();
      x.clip(path);
      x.fillStyle = spec.stripes;
      for (let y = 0; y < H; y += 36) x.fillRect(0, y, W, 14);
      x.restore();
    }
    // fabric texture + sensor noise
    const d = x.getImageData(0, 0, W, H);
    for (let i = 0; i < d.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 16;
      d.data[i] += n;
      d.data[i + 1] += n;
      d.data[i + 2] += n;
      if (spec.cast) {
        d.data[i] *= 1.07;
        d.data[i + 2] *= 0.84;
      }
    }
    x.putImageData(d, 0, 0);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, spec);
const TEE =
  'M250 230 L380 190 Q450 250 520 190 L650 230 L800 380 L700 470 L640 410 L640 900 L260 900 L260 410 L200 470 L100 380 Z';
const TROUSERS = 'M300 150 L600 150 L640 1000 L480 1000 L450 450 L420 1000 L260 1000 Z';
const SNEAKER =
  'M120 640 L130 520 Q240 470 330 440 L440 380 Q520 430 600 460 L760 520 Q800 545 795 590 L795 640 Z';

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(B);
  await p.waitForTimeout(500);
  const photos = [
    { name: 'IMG_2001.jpg', spec: { path: TEE, color: '#22304d', bg: ['#efe9df', '#cfc6b8'], cast: true } },
    { name: 'IMG_2002.jpg', spec: { path: TROUSERS, color: '#5b6068', bg: 'wood' } },
    { name: 'IMG_2003.jpg', spec: { path: SNEAKER, color: '#f2f0ea', bg: ['#a9a69f', '#8d8a84'] } },
    {
      name: 'IMG_2004.jpg',
      spec: { path: TEE, color: '#f3efe6', stripes: '#1f2a44', bg: ['#d8d3ca', '#c4beb3'] },
    },
  ];
  const files = [];
  for (const ph of photos)
    files.push({
      name: ph.name,
      mimeType: 'image/jpeg',
      buffer: Buffer.from(await makePhoto(p, ph.spec), 'base64'),
    });
  // save raw photos for visual comparison
  require('fs').writeFileSync((process.env.SHOTS || '/tmp') + '/raw-tee.jpg', files[0].buffer);
  require('fs').writeFileSync((process.env.SHOTS || '/tmp') + '/raw-trousers.jpg', files[1].buffer);
  await p.goto(B + '#/wardrobe/add');
  await p.waitForTimeout(300);
  const t0 = Date.now();
  await p.locator('input[type=file][multiple]').setInputFiles(files);
  await p.waitForFunction(
    () => document.querySelectorAll('.draft').length === 4 && !document.querySelector('.spinner'),
    null,
    { timeout: 60000 },
  );
  console.log('4 photos processed in', Date.now() - t0, 'ms');
  for (const d of await p.locator('.draft').all())
    console.log(
      ' •',
      await d.locator('.draft-name').innerText(),
      '|',
      await d.locator('.draft-main .small.muted').first().innerText(),
      '| guesses:',
      (await d.locator('.identity .chip').allInnerTexts()).join(', '),
    );
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/p-review.png', fullPage: true });
  let k = 0;
  for (const d of await p.locator('.draft .draft-img').all())
    await d.screenshot({ path: `${process.env.SHOTS || '/tmp'}/p-draft${k++}.png` });
  // Type what it is on the trousers
  const d2 = p.locator('.draft').nth(1);
  await d2.locator('.identity input').fill('charcoal wool trousers from Uniqlo');
  console.log('preview chips:', await d2.locator('.identity .pill').allInnerTexts());
  await d2.getByRole('button', { name: 'Use', exact: true }).click();
  await p.waitForTimeout(200);
  console.log(
    'after typing →',
    await d2.locator('.draft-name').innerText(),
    '|',
    await d2.locator('.draft-main .small.muted').first().innerText(),
  );
  // Correct the tee to Polo via guess chip (teaches the learner)
  const d1 = p.locator('.draft').first();
  const polo = d1.locator('.identity .chip', { hasText: 'Polo shirt' });
  if (await polo.count()) {
    await polo.click();
  } else {
    await d1.locator('.identity input').fill('navy polo');
    await d1.getByRole('button', { name: 'Use', exact: true }).click();
  }
  console.log('tee corrected →', await d1.locator('.draft-main .small.muted').first().innerText());
  // Touch up the sneaker: tap the background
  const d3 = p.locator('.draft').nth(2);
  await d3.getByRole('button', { name: 'Touch up' }).click();
  await p.waitForSelector('.studio canvas');
  await p.waitForTimeout(300);
  const box = await p.locator('.studio canvas').boundingBox();
  await p.mouse.click(box.x + 8, box.y + 8);
  await p.waitForTimeout(200);
  await p.getByRole('button', { name: 'Preview result' }).click();
  await p.waitForTimeout(400);
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/p-studio.png' });
  await p.getByRole('button', { name: 'Done' }).click();
  await p.waitForTimeout(400);
  await p.getByRole('button', { name: /Save all 4/ }).click();
  await p.waitForFunction(() => location.hash === '#/wardrobe', null, { timeout: 20000 });
  await p.waitForTimeout(800);
  console.log('wardrobe tiles:', await p.locator('.wgrid .tile').count());
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/p-wardrobe.png', fullPage: true });

  // Learning: a new, similar tee photo should now be recognised as a polo
  await p.goto(B + '#/wardrobe/add');
  await p.waitForTimeout(300);
  const again = Buffer.from(
    await makePhoto(p, { path: TEE, color: '#5a2330', bg: ['#e9e4da', '#d2cabd'] }),
    'base64',
  );
  await p
    .locator('input[type=file][multiple]')
    .setInputFiles([{ name: 'IMG_2010.jpg', mimeType: 'image/jpeg', buffer: again }]);
  await p.waitForSelector('.draft', { timeout: 30000 });
  await p.waitForTimeout(300);
  console.log(
    'similar photo →',
    await p.locator('.draft .small.muted').first().innerText(),
    '|',
    await p
      .locator('.identity .tiny.muted')
      .first()
      .innerText()
      .catch(() => '(no learned match)'),
  );
  await p.getByRole('button', { name: /Save/ }).last().click();
  await p.waitForTimeout(800);

  // Live camera: snap two shots with Chromium's fake camera
  await p.goto(B + '#/wardrobe/add');
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Take photos' }).click();
  await p.waitForSelector('.camera-full video');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/p-camera.png' });
  await p.getByRole('button', { name: 'Take photo' }).click();
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Take photo' }).click();
  await p.waitForTimeout(400);
  console.log('camera tray:', await p.locator('.camera-thumb').count());
  await p.getByRole('button', { name: 'Done' }).click();
  await p.waitForFunction(
    () => document.querySelectorAll('.draft').length === 2 && !document.querySelector('.spinner'),
    null,
    { timeout: 30000 },
  );
  console.log('camera drafts:', await p.locator('.draft').count());

  // Save the camera drafts, then: no-photo, just type it
  await p.getByRole('button', { name: /Save all 2/ }).click();
  await p.waitForTimeout(1500);
  await p.goto(B + '#/');
  await p.waitForTimeout(200);
  await p.goto(B + '#/wardrobe/add');
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: /just type what it is/ }).click();
  await p.waitForTimeout(200);
  await p.locator('.identity input').fill('brown suede chelsea boots');
  await p.getByRole('button', { name: 'Use', exact: true }).click();
  await p.waitForTimeout(200);
  console.log(
    'typed only →',
    await p.locator('.draft-name').innerText(),
    '|',
    await p.locator('.draft-main .small.muted').first().innerText(),
  );
  await p.getByRole('button', { name: /Save/ }).last().click();
  await p.waitForTimeout(800);
  for (let i = 0; i < 4; i++) {
    const el = p.locator('.wgrid .tile').nth(i);
  }
  await p.goto(B + '#/wardrobe');
  await p.waitForTimeout(800);
  await p.screenshot({ path: (process.env.SHOTS || '/tmp') + '/p-wardrobe2.png', fullPage: true });

  // Edit photo of an existing item
  await p.goto(B + '#/wardrobe');
  await p.waitForTimeout(500);
  await p.locator('.wgrid .tile', { hasText: 'Charcoal wool trousers' }).first().click();
  await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Edit photo' }).click();
  await p.waitForSelector('.studio canvas', { timeout: 15000 });
  await p.getByRole('button', { name: 'Done' }).click();
  await p.waitForTimeout(800);
  console.log(
    'edit photo toast:',
    await p
      .locator('.toast')
      .innerText()
      .catch(() => 'none'),
  );
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  await browser.close();
})().catch((e) => {
  console.error('FAILED', e.message);
  process.exit(1);
});
