import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

import { launchArgs } from './support/gpu';

/* Chrome takes these addresses of this computer for what the names say. */
const PUBLIC = '127.0.0.1';
const PRIVATE = '127.0.0.2';
test.use({
  launchOptions: { args: [...launchArgs(), `--ip-address-space-overrides=${PUBLIC}:0=public,${PRIVATE}:0=local`] },
});

const servers: Server[] = [];
async function serve(address: string, body: string): Promise<string> {
  const server = createServer((_request, response) => response.setHeader('content-type', 'text/html').end(body));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, address, resolve));
  return `http://${address}:${(server.address() as AddressInfo).port}`;
}
test.afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/**
 * The unit tests use a stand-in for Chrome. This asks the real one, which can change its rules with any version. A
 * browser without a window can't leave its question open, so the row with an unanswered question is only there.
 */
test('tells a private games host from a public one and from a server that is off', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'the browser answers the same way at every size');
  test.skip(process.platform === 'darwin', 'a Mac has no second address of its own');
  const { outputFiles } = await build({
    stdin: {
      contents: `export { localNetworkQuestion } from './src/features/live-preview/local-network';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'app',
    define: { 'import.meta.env.VITE_GAMES_ORIGIN': 'globalThis.games' },
    write: false,
  });
  const app = await serve(PUBLIC, '<title>app</title>');
  const privateHost = await serve(PRIVATE, 'here');
  /* The page's own check leaves 127.0.0.1 out, so the public games host has a name. */
  const publicHost = (await serve(PUBLIC, 'here')).replace(PUBLIC, 'localhost');
  await page.goto(app);
  await page.addScriptTag({ content: outputFiles[0]!.text });

  const session = await browser.newBrowserCDPSession();
  const { targetInfos } = await session.send('Target.getTargets');
  const { browserContextId } = targetInfos.find((target) => target.url.startsWith(app))!;
  const answer = (setting: 'prompt' | 'denied' | 'granted') =>
    session.send('Browser.setPermission', {
      permission: { name: 'local-network' },
      setting,
      origin: app,
      browserContextId,
    });
  const ask = (games: string) =>
    page.evaluate((origin) => {
      const scope = globalThis as unknown as {
        games: string;
        app: { localNetworkQuestion(): Promise<string | undefined> };
      };
      scope.games = origin;
      return scope.app.localNetworkQuestion();
    }, games);

  await answer('denied');
  expect(await ask(privateHost)).toBe('denied');
  expect(await ask(publicHost)).toBeUndefined();
  await answer('granted');
  expect(await ask(privateHost)).toBeUndefined();
  await answer('prompt');
  expect(await ask(publicHost)).toBeUndefined();
  servers.pop()!.close();
  expect(await ask(publicHost)).toBeUndefined();
});
