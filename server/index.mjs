// `npm start` / `npm run serve`: start FITMIND from the source folder.
// Settings come from environment variables; see server/start.mjs for what runs.

import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { startServer } from './start.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

await startServer({
  dataDir: process.env.FITMIND_DATA ?? join(root, 'data'),
  staticDir: join(root, 'client', 'dist'),
  apkFile: process.env.FITMIND_APK ?? join(root, 'dist-android', 'FITMIND.apk'),
  httpPort: Number(process.env.PORT ?? 8787),
  httpsPort: Number(process.env.HTTPS_PORT ?? 8443),
  mode: process.env.FITMIND_MODE === 'cloud' ? 'cloud' : 'local',
});
