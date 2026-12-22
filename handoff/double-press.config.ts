import base from '../playwright.config';

/* My double-press test against a built app that stands somewhere else (PART_DIST). */
const servers = base.webServer as { command: string }[];
export default {
  ...base,
  testDir: '.',
  testMatch: 'double-press.spec.ts',
  outputDir: '/home/user/wt/out/rollback-once/pw-out',
  reporter: 'line',
  timeout: 60_000,
  webServer: servers
    .map((server) => (server.command.includes('vite preview') ? { ...server, command: `${server.command} --outDir ${process.env.PART_DIST}` } : server))
    .map((server) => ({ ...server, cwd: '/home/user/wt/cover/apps/web' })),
};
