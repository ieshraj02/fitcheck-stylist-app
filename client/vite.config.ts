import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * Emits sw.js with a precache list of every built asset, so the whole app
 * shell (JS, CSS, fonts, icons) is available offline after the first visit.
 */
function serviceWorker(): Plugin {
  return {
    name: 'fitmind-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.endsWith('.woff') && !/-(cyrillic|greek|vietnamese)/.test(f));
      const version = Date.now().toString(36);
      const tpl = readFileSync(new URL('./sw-template.js', import.meta.url), 'utf8');
      const src = tpl
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(['./', 'index.html', 'manifest.webmanifest', 'icon.svg', ...files]));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  root,
  base: './',
  plugins: [react(), serviceWorker()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 900 },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
  },
  test: {
    root,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
