import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createApp } from './app.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT ?? 8787);
const { server } = createApp({
  dataDir: process.env.FITMIND_DATA ?? join(here, '..', 'data'),
  staticDir: join(here, '..', 'client', 'dist'),
});
server.listen(port, () => console.log(`FITMIND server on http://localhost:${port}`));
