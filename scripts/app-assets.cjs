// Renders the Android and iOS app icons and splash screens from FITMIND's artwork.
// Dev-only: node scripts/app-assets.cjs  (uses the Playwright Chromium)
const { chromium } = require('playwright');
const { join } = require('path');
const RES = join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');
const IOS = join(__dirname, '..', 'ios', 'App', 'App', 'Assets.xcassets');
const INK = '#161514',
  IVORY = '#F6F2EA',
  TAUPE = '#C9BBA8';
const hanger = (stroke, w) =>
  `<path d="M256 150a26 26 0 1 1 26 26c-13 0-26 8-26 21v15" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"/><path d="M256 212 126 318a10 10 0 0 0 6 18h248a10 10 0 0 0 6-18Z" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round"/>`;
// Full icon (legacy launchers)
const legacy = (round) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${round ? `<circle cx="256" cy="256" r="256" fill="${INK}"/>` : `<rect width="512" height="512" rx="96" fill="${INK}"/>`}<g transform="translate(0 20)">${hanger(IVORY, 16)}</g><text x="256" y="410" text-anchor="middle" font-family="Georgia,serif" font-size="44" letter-spacing="12" fill="${TAUPE}">FITMIND</text></svg>`;
// Adaptive foreground: content within the central 66/108 safe zone, transparent around
const fg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g transform="translate(256 256) scale(0.56) translate(-256 -240)">${hanger(IVORY, 18)}<text x="256" y="410" text-anchor="middle" font-family="Georgia,serif" font-size="46" letter-spacing="12" fill="${TAUPE}">FITMIND</text></g></svg>`;
const splash = (w, h) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${IVORY}"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="Georgia,serif" font-size="${Math.round(Math.min(w, h) * 0.075)}" letter-spacing="${Math.round(Math.min(w, h) * 0.022)}" fill="${INK}">FITMIND</text><text x="50%" y="${h / 2 + Math.min(w, h) * 0.075}" dominant-baseline="middle" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-size="${Math.round(Math.min(w, h) * 0.032)}" fill="#7d6e5f">your personal stylist</text></svg>`;
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const shot = async (svg, w, h, file, transparent) => {
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(
      `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${w}" height="${h}" `)}</body></html>`,
    );
    await p.screenshot({ path: file, omitBackground: !!transparent });
  };
  for (const [d, k] of Object.entries(DENS)) {
    await shot(legacy(false), 48 * k, 48 * k, join(RES, `mipmap-${d}`, 'ic_launcher.png'), true);
    await shot(legacy(true), 48 * k, 48 * k, join(RES, `mipmap-${d}`, 'ic_launcher_round.png'), true);
    await shot(fg, 108 * k, 108 * k, join(RES, `mipmap-${d}`, 'ic_launcher_foreground.png'), true);
    for (const o of ['port', 'land']) {
      const [w, h] = o === 'port' ? [320 * k, 480 * k] : [480 * k, 320 * k];
      await shot(splash(w, h), w, h, join(RES, `drawable-${o}-${d}`, 'splash.png'));
    }
  }
  await shot(splash(480, 800), 480, 800, join(RES, 'drawable', 'splash.png'));
  // iOS: one square 1024 icon with no transparency (iOS rounds the corners itself)
  const iosIcon = legacy(false).replace('rx="96" ', '');
  await shot(iosIcon, 1024, 1024, join(IOS, 'AppIcon.appiconset', 'AppIcon-512@2x.png'));
  for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'])
    await shot(splash(2732, 2732), 2732, 2732, join(IOS, 'Splash.imageset', f));
  await b.close();
  console.log('Android and iOS icons and splash screens written.');
})();
