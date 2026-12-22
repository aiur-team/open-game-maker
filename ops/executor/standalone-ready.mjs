import { resolve } from 'node:path';

import { testSoftwareRenderer } from '../../packages/gm-cli/dist/test-renderer.js';
import { runBoot } from '../../packages/gm-verify/dist/boot.js';
import { serveStatic } from '../../packages/gm-verify/dist/server.js';

const configured = process.env.GM_VERIFY_SOFTWARE_GL;
if (configured !== undefined && !['true', 'false', '1', '0'].includes(configured))
  throw new Error('invalid GM_VERIFY_SOFTWARE_GL');
const server = await serveStatic(resolve('dist'), { game: true });
try {
  const result = await runBoot({
    url: server.url,
    outDir: resolve('shots/boot'),
    viewports: ['phone', 'tablet-landscape'],
    runtimeDir: process.env.XDG_RUNTIME_DIR,
    software: testSoftwareRenderer(configured === undefined ? undefined : ['true', '1'].includes(configured)),
  });
  if (!result.ok) {
    console.error(JSON.stringify(result));
    process.exitCode = 1;
  }
} finally {
  await server.close();
}
