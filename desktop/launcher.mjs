// FITMIND.exe — the desktop program.
//
// Double-click it and FITMIND starts, then opens in its own window. Everything
// it stores lives in the folder next to the program:
//
//   FITMIND/
//     FITMIND.exe        this program
//     app/               the app itself
//     FITMIND.apk        the Android app, offered to phones
//     data/              your wardrobe, photos, settings (created on first run)
//
// The window is Microsoft Edge (built into Windows) or Chrome in "app mode":
// no address bar, its own taskbar icon, and none of Electron's extra weight.
// This console window shows the QR code for your phone; closing it stops FITMIND.

import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { startServer } from '../server/start.mjs';

const PORT = 8787;
const URL_ = `http://localhost:${PORT}`;

/** Where the program and its folders are. */
function locate() {
  let packaged = false;
  try {
    packaged = require('node:sea').isSea();
  } catch {
    /* running from source */
  }
  // Packaged: the folder containing FITMIND.exe. From source: the repository.
  const root = packaged ? dirname(process.execPath) : join(process.cwd());
  return {
    root,
    appDir: packaged ? join(root, 'app') : join(root, 'client', 'dist'),
    dataDir: join(root, 'data'),
    apkFile: packaged ? join(root, 'FITMIND.apk') : join(root, 'dist-android', 'FITMIND.apk'),
  };
}

async function alreadyRunning() {
  try {
    const r = await fetch(`${URL_}/api/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok && (await r.json()).ok === true;
  } catch {
    return false;
  }
}

/** First browser that exists, opened in app mode with its own profile inside data/. */
function openWindow(dataDir) {
  if (process.env.FITMIND_NO_WINDOW) return false; // automated tests: server only
  const profile = join(dataDir, 'window');
  mkdirSync(profile, { recursive: true });
  const appArgs = [
    `--app=${URL_}`,
    `--user-data-dir=${profile}`,
    '--window-size=1280,860',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  const env = process.env;
  const candidates =
    {
      win32: [
        `${env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${env.LOCALAPPDATA}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
        `${env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
      ],
      darwin: [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
      ],
      linux: [
        '/usr/bin/microsoft-edge',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
      ],
    }[process.platform] ?? [];

  const browser = candidates.find((p) => p && !p.includes('undefined') && existsSync(p));
  if (browser) {
    spawn(browser, appArgs, { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
  // No Edge/Chrome: fall back to the default browser (works, just with an address bar)
  const open = { win32: ['cmd', ['/c', 'start', '', URL_]], darwin: ['open', [URL_]] }[process.platform] ?? [
    'xdg-open',
    [URL_],
  ];
  spawn(open[0], open[1], { detached: true, stdio: 'ignore' }).unref();
  return false;
}

async function main() {
  process.title = 'FITMIND';
  const where = locate();
  mkdirSync(where.dataDir, { recursive: true });

  if (await alreadyRunning()) {
    console.log('\n  FITMIND is already running — opening another window.\n');
    openWindow(where.dataDir);
    setTimeout(() => process.exit(0), 1500);
    return;
  }

  try {
    await startServer({
      dataDir: where.dataDir,
      staticDir: where.appDir,
      apkFile: where.apkFile,
      httpPort: PORT,
      httpsPort: 8443,
    });
  } catch (e) {
    console.error(
      `\n  FITMIND couldn't start: ${e.code === 'EADDRINUSE' ? 'another program is using port 8787 or 8443.' : e.message}\n`,
    );
    // Keep the window open so the message can be read (double-clicked consoles vanish on exit).
    console.error('  Press Enter to close this window.');
    process.stdin.resume();
    process.stdin.once('data', () => process.exit(1));
    process.stdin.once('end', () => process.exit(1));
    return;
  }
  const own = openWindow(where.dataDir);
  console.log(own ? '  FITMIND opened in its own window.' : '  FITMIND opened in your browser.');
  console.log('  Keep this window open while you use FITMIND (minimise it if you like).\n');
}

main();
