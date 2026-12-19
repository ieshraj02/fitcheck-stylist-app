// Runs the API server (with --watch) and the Vite dev server together.
import { spawn } from 'node:child_process';
const run = (cmd, args) => spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
const procs = [run('npm', ['run', 'dev:server']), run('npm', ['run', 'dev:client'])];
const stop = () => {
  procs.forEach((p) => p.kill());
  process.exit();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
