import process, { env } from 'node:process';

import { startBrowserSystem } from '../../../../services/api/test/browser-system-harness';
import { requireHealthyApi } from './api-health';

const appOrigin = `http://127.0.0.1:${env.OGM_WEB_E2E_PORT ?? '23170'}`;
const port = Number(env.OGM_API_PORT ?? '8787');
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('OGM_API_PORT must be a valid TCP port');
const api = await startBrowserSystem(appOrigin, undefined, undefined, undefined, {
  port,
  onBootLog: (line) => console.log(`[browser API] ${JSON.stringify(line)}`),
  checkReady: requireHealthyApi,
});
console.log(`[browser API] ready ${api.origin}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void api.close().catch((error: unknown) => {
      console.error('[browser API] shutdown failed', error);
      process.exitCode = 1;
    });
  });
}
