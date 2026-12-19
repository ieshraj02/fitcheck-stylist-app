// One command to run FITMIND on this PC:  npm start
// Installs dependencies the first time, builds the app when it is missing or
// out of date, then starts the server (with the QR code for your phone).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 5)) {
  console.error(
    `\n  FITMIND needs Node.js 22.5 or newer (you have ${process.versions.node}). Get it from https://nodejs.org\n`,
  );
  process.exit(1);
}
const win = process.platform === 'win32';
const run = (args) => execFileSync('npm', args, { cwd: root, stdio: 'inherit', shell: win });

if (!existsSync(join(root, 'node_modules', 'vite'))) {
  console.log('\n› First run: installing (one time)…');
  run(['install', '--no-audit', '--no-fund']);
}

const newest = (dir) => {
  let t = 0;
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    t = Math.max(t, f.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
};
const built = join(root, 'client', 'dist', 'index.html');
if (!existsSync(built) || newest(join(root, 'client', 'src')) > statSync(built).mtimeMs) {
  console.log('\n› Building the app…');
  run(['run', 'build']);
}

const child = spawn(
  process.execPath,
  ['--no-warnings=ExperimentalWarning', join(root, 'server', 'index.mjs')],
  { cwd: root, stdio: 'inherit' },
);
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
