// FITMIND server entry point.
//
// Default ("local") mode — your PC is the server:
//   • http://localhost:8787      for this PC's browser (loopback only)
//   • https://<wifi-ip>:8443     for your phone on the same Wi-Fi (self-signed, pinned by the app)
//   • a QR code in this terminal pairs a phone in one scan
// FITMIND_MODE=cloud runs a single HTTP listener for hosting behind a reverse proxy.

import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer as createHttps } from 'node:https';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createApp } from './app.mjs';
import { ensureTls, lanAddresses, pairUrl, qrTerminal } from './local.mjs';
import { startMaintenance } from './maintenance.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..');
const dataDir = process.env.FITMIND_DATA ?? join(root, 'data');
const staticDir = join(root, 'client', 'dist');
const httpPort = Number(process.env.PORT ?? 8787);
const httpsPort = Number(process.env.HTTPS_PORT ?? 8443);
const cloud = process.env.FITMIND_MODE === 'cloud';
const apkFile = process.env.FITMIND_APK ?? join(root, 'dist-android', 'FITMIND.apk');

if (!existsSync(join(staticDir, 'index.html'))) {
  console.error('\n  The app has not been built yet. Run:  npm run build\n');
}

if (cloud) {
  const { server, db } = createApp({ dataDir, staticDir });
  startMaintenance({ db, dataDir });
  server.listen(httpPort, () => console.log(`FITMIND (cloud mode) on http://0.0.0.0:${httpPort}`));
} else {
  let ips = lanAddresses();
  let tls = await ensureTls(dataDir, ips);
  const app = createApp({ dataDir, staticDir, local: { lanIps: () => ips, httpsPort, spkiPin: tls.spkiPin, apkFile } });
  startMaintenance({ db: app.db, dataDir });

  // This PC's browser: loopback only, never reachable from the network
  app.server.listen(httpPort, '127.0.0.1');
  // Phones on the Wi-Fi: HTTPS only
  const https = createHttps({ key: tls.key, cert: tls.cert }, app.handler);
  https.listen(httpsPort, '0.0.0.0');

  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const newCode = () => {
    const code = Array.from(randomBytes(8), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b & 31]).join('');
    app.db.prepare('INSERT INTO pair_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(code), app.ownerId, Date.now() + 10 * 60000);
    return code;
  };
  const banner = async () => {
    console.log('\n  ┌──────────────────────────────────────────────────────────┐');
    console.log('  │  FITMIND is running on this PC                           │');
    console.log('  └──────────────────────────────────────────────────────────┘');
    console.log(`\n  On this PC:   http://localhost:${httpPort}`);
    if (!ips.length) {
      console.log('\n  No Wi-Fi / network connection found — phones can connect once this PC is on a network.\n');
      return;
    }
    const url = pairUrl(ips[0], httpsPort, newCode(), tls.spkiPin);
    console.log(`  On your phone: scan this QR code (same Wi-Fi). It works once, for 10 minutes.\n`);
    console.log((await qrTerminal(url)).replace(/^/gm, '    '));
    console.log(`  Or open:  ${url}`);
    if (ips.length > 1) console.log(`  Other addresses of this PC: ${ips.slice(1).join(', ')}`);
    console.log('\n  The first time, your phone may warn that the connection is "not private":');
    console.log('  that is this PC\'s own certificate. The Android app checks it automatically.');
    console.log(`\n  Press Enter for a new QR code · Ctrl+C to stop\n`);
  };
  await banner();
  process.stdin.on('data', () => { void banner(); });

  // Wi-Fi changed? Re-issue the certificate (same key, so paired phones stay trusted).
  setInterval(async () => {
    const now = lanAddresses();
    if (JSON.stringify(now) === JSON.stringify(ips)) return;
    ips = now;
    tls = await ensureTls(dataDir, ips);
    https.setSecureContext({ key: tls.key, cert: tls.cert });
    console.log(`\n  Network changed — now reachable at ${ips.map((i) => `https://${i}:${httpsPort}`).join(', ') || '(no network)'}. Press Enter for a new QR code.`);
  }, 30000).unref();
}
