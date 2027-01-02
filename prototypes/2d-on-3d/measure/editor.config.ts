import { fileURLToPath } from 'node:url';

import web from '../../../apps/web/playwright.config';

/* The app's own browser tests and servers, pointed at editor.spec.ts. Run it as README.md says. */
const cwd = fileURLToPath(new URL('../../../apps/web/', import.meta.url));
const servers = web.webServer as object[];
export default {
  ...web,
  testDir: fileURLToPath(new URL('.', import.meta.url)),
  testMatch: 'editor.spec.ts',
  outputDir: `${process.env.OGM_PROOF_BUILDS}/editor-results`,
  reporter: [['list']],
  projects: web.projects!.filter(({ name }) => name === 'desktop'),
  webServer: servers.map((server) => ({ ...server, cwd })),
};
