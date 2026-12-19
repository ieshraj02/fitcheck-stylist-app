// Starts FITMIND's server. Used by `npm start` (server/index.mjs) and by the
// desktop program (desktop/launcher.mjs), which pass in where things live.
//
// Local mode (default) — your PC is the server:
//   • http://localhost:<httpPort>    this PC's browser / app window (loopback only)
//   • https://<wifi-ip>:<httpsPort>  phones on the same Wi-Fi (self-signed, pinned by the app)
//   • a QR code in the console pairs a phone in one scan
// Cloud mode: a single HTTP listener with email accounts, for hosting behind HTTPS.

import { createServer as createHttps } from 'node:https';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.mjs';
import { ensureTls, lanAddresses, pairUrl, qrTerminal } from './local.mjs';
import { startMaintenance } from './maintenance.mjs';

/**
 * @param {object} o
 * @param {string} o.dataDir     where the database, photos and certificate live
 * @param {string} o.staticDir   the built app (client/dist)
 * @param {string} [o.apkFile]   Android app to offer phones
 * @param {number} [o.httpPort]
 * @param {number} [o.httpsPort]
 * @param {'local'|'cloud'} [o.mode]
 * @param {boolean} [o.interactive]  press Enter for a new QR code
 * @returns {Promise<{ url: string, stop: () => void }>}
 */
export async function startServer({
  dataDir,
  staticDir,
  apkFile,
  httpPort = 8787,
  httpsPort = 8443,
  mode = 'local',
  interactive = true,
}) {
  if (!existsSync(join(staticDir, 'index.html'))) {
    console.error('\n  The app has not been built yet. Run:  npm run build\n');
  }

  if (mode === 'cloud') {
    const { server, db } = createApp({ dataDir, staticDir });
    startMaintenance({ db, dataDir });
    await listen(server, httpPort, '0.0.0.0');
    console.log(`FITMIND (cloud mode) on http://0.0.0.0:${httpPort}`);
    return { url: `http://localhost:${httpPort}`, stop: () => server.close() };
  }

  let ips = lanAddresses();
  let tls = await ensureTls(dataDir, ips);
  const app = createApp({
    dataDir,
    staticDir,
    local: { lanIps: () => ips, httpsPort, spkiPin: tls.spkiPin, apkFile },
  });
  startMaintenance({ db: app.db, dataDir });

  // This PC's browser: loopback only, never reachable from the network
  await listen(app.server, httpPort, '127.0.0.1');
  // Phones on the Wi-Fi: HTTPS only
  const https = createHttps({ key: tls.key, cert: tls.cert }, app.handler);
  await listen(https, httpsPort, '0.0.0.0');

  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const newCode = () => {
    const code = Array.from(randomBytes(8), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b & 31]).join('');
    app.db
      .prepare('INSERT INTO pair_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha(code), app.ownerId, Date.now() + 10 * 60000);
    return code;
  };
  const banner = async () => {
    console.log('\n  ┌──────────────────────────────────────────────────────────┐');
    console.log('  │  FITMIND is running on this PC                           │');
    console.log('  └──────────────────────────────────────────────────────────┘');
    console.log(`\n  On this PC:   http://localhost:${httpPort}`);
    console.log(`  Your data:    ${dataDir}`);
    if (!ips.length) {
      console.log(
        '\n  No Wi-Fi / network connection found — phones can connect once this PC is on a network.\n',
      );
      return;
    }
    const url = pairUrl(ips[0], httpsPort, newCode(), tls.spkiPin);
    console.log(`\n  On your phone: scan this QR code (same Wi-Fi). It works once, for 10 minutes.\n`);
    console.log((await qrTerminal(url)).replace(/^/gm, '    '));
    console.log(`  Or open:  ${url}`);
    if (ips.length > 1) console.log(`  Other addresses of this PC: ${ips.slice(1).join(', ')}`);
    console.log('\n  The first time, your phone may warn that the connection is "not private":');
    console.log("  that is this PC's own certificate. The Android app checks it automatically.");
    console.log(
      `\n  ${interactive ? 'Press Enter for a new QR code · ' : ''}Close this window to stop FITMIND\n`,
    );
  };
  await banner();
  if (interactive) process.stdin.on('data', () => void banner());

  // Wi-Fi changed? Re-issue the certificate (same key, so paired phones stay trusted).
  const watch = setInterval(async () => {
    const now = lanAddresses();
    if (JSON.stringify(now) === JSON.stringify(ips)) return;
    ips = now;
    tls = await ensureTls(dataDir, ips);
    https.setSecureContext({ key: tls.key, cert: tls.cert });
    console.log(
      `\n  Network changed — now reachable at ${ips.map((i) => `https://${i}:${httpsPort}`).join(', ') || '(no network)'}.`,
    );
  }, 30000);
  watch.unref();

  return {
    url: `http://localhost:${httpPort}`,
    stop: () => {
      clearInterval(watch);
      app.server.close();
      https.close();
    },
  };
}

/** server.listen as a promise that rejects if the port is taken. */
function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}
