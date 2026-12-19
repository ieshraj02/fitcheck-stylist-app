// Builds the desktop program:
//   dist-desktop/FITMIND-Windows/   FITMIND.exe + app/ + FITMIND.apk  (portable — copy anywhere)
//   dist-desktop/FITMIND-Linux/     fitmind + app/                     (same, for Linux)
//
//   npm run desktop:build
//
// How: Node's "single executable application" feature. We take the official
// Node runtime for the target platform (checksum-verified), give it FITMIND's
// icon, and inject the bundled launcher + server. No installer, no runtime to
// install, and the app window is the system's own browser engine in app mode.
// macOS needs code signing on a Mac, so Mac users use "Start FITMIND.command".

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  chmodSync,
  copyFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = join(root, 'dist-desktop');
const work = join(out, '.build');
const NODE_VERSION = process.versions.node; // the SEA blob must match the runtime exactly
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd === 'npm',
    ...opts,
  });

// 1. The app itself
if (!process.argv.includes('--skip-client')) {
  console.log('› Building the app');
  run('npm', ['run', 'build']);
}

// 2. Bundle launcher + server into one CommonJS file (SEA requirement)
console.log('› Bundling the program');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const { build } = await import('esbuild');
await build({
  entryPoints: [join(root, 'desktop', 'launcher.mjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: join(work, 'launcher.cjs'),
  external: ['node:*'],
  // Hide Node's "SQLite is experimental" notice — it means nothing to someone using FITMIND.
  banner: {
    js: "const __warn = process.emitWarning; process.emitWarning = (w, ...a) => { if (!String(w).includes('SQLite')) __warn.call(process, w, ...a); };",
  },
  logLevel: 'warning',
});

// 3. Prepare the blob Node will run on start
writeFileSync(
  join(work, 'sea-config.json'),
  JSON.stringify({
    main: join(work, 'launcher.cjs'),
    output: join(work, 'sea.blob'),
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
  }),
);
run(process.execPath, ['--experimental-sea-config', join(work, 'sea-config.json')], { stdio: 'pipe' });

// 4. Official runtimes, verified against nodejs.org's published checksums
async function download(url, file) {
  if (existsSync(file)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
const sums = await (await fetch(`https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt`)).text();
const verify = (file, name) => {
  const want = sums
    .split('\n')
    .find((l) => l.endsWith(`  ${name}`))
    ?.split(' ')[0];
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (!want || want !== got) throw new Error(`Checksum mismatch for ${name} — refusing to build`);
};
const cache = join(out, '.cache');
mkdirSync(cache, { recursive: true });

async function assemble({ folder, exeName, runtime, windows }) {
  const dir = join(out, folder);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const target = join(dir, exeName);
  copyFileSync(runtime, target);
  const { inject } = await import('postject');
  await inject(target, 'NODE_SEA_BLOB', readFileSync(join(work, 'sea.blob')), {
    sentinelFuse: FUSE,
    overwrite: true,
  });
  // Branding goes last: it rewrites the resource table and keeps the injected app inside it.
  if (windows) writeFileSync(target, await brandWindowsExe(readFileSync(target)));
  if (!windows) chmodSync(target, 0o755);
  cpSync(join(root, 'client', 'dist'), join(dir, 'app'), { recursive: true });
  const apk = join(root, 'dist-android', 'FITMIND.apk');
  if (existsSync(apk)) copyFileSync(apk, join(dir, 'FITMIND.apk'));
  writeFileSync(
    join(dir, windows ? 'Read me.txt' : 'README.txt'),
    readme(exeName, windows).replace(/\n/g, windows ? '\r\n' : '\n'),
  );
  console.log(`✓ ${folder}/${exeName}`);
}

/** FITMIND icon + name/version in Windows' file properties (and drop Node's signature, which no longer applies). */
async function brandWindowsExe(buf) {
  const ResEdit = await import('resedit');
  const exe = ResEdit.NtExecutable.from(buf, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(join(root, 'desktop', 'fitmind.ico')));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const id = groups[0]?.id ?? 1,
    lang = groups[0]?.lang ?? 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    id,
    lang,
    icon.icons.map((i) => i.data),
  );
  const [vi] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (vi) {
    const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
      .version.split('.')
      .map(Number);
    vi.setFileVersion(version[0], version[1], version[2], 0, 1033);
    vi.setProductVersion(version[0], version[1], version[2], 0, 1033);
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        ProductName: 'FITMIND',
        FileDescription: 'FITMIND — your personal stylist',
        CompanyName: 'FITMIND',
        OriginalFilename: 'FITMIND.exe',
        InternalName: 'FITMIND',
        LegalCopyright: '',
      },
    );
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exe);
  return Buffer.from(exe.generate());
}

function readme(exeName, windows) {
  return `FITMIND — your personal stylist
================================

Start:   double-click ${exeName}${windows ? '' : ' (or run ./fitmind)'}
         FITMIND opens in its own window. A console window shows the QR code
         for your phone; keep it open (minimised is fine) while you use FITMIND.

Phone:   connect your phone to the same Wi-Fi and scan the QR code.
         Android: choose "Install the Android app" (FITMIND.apk in this folder).
         iPhone: use it in Safari, or install the iOS app if you've built it.

Your data stays in this folder:
   data/        wardrobe, photos, settings, the window's own browser profile
   app/         the app itself (don't change)
   FITMIND.apk  Android app offered to phones

Moving or backing up: close FITMIND, then copy the whole folder.
${
  windows
    ? `
First start on Windows:
 • "Windows protected your PC" → More info → Run anyway. FITMIND isn't
   signed with a paid certificate; that's the only reason Windows warns.
 • If the firewall asks, allow "Private networks" so your phone can connect.
`
    : ''
}`;
}

console.log('› Packaging');
const winExe = join(cache, `node-v${NODE_VERSION}-win-x64.exe`);
await download(`https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe`, winExe);
verify(winExe, 'win-x64/node.exe');
await assemble({ folder: 'FITMIND-Windows', exeName: 'FITMIND.exe', runtime: winExe, windows: true });
if (process.platform === 'linux')
  await assemble({ folder: 'FITMIND-Linux', exeName: 'fitmind', runtime: process.execPath, windows: false });
rmSync(work, { recursive: true, force: true });
console.log(`\nDone → ${out}`);
