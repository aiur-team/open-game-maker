import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { AUDIO_OUTPUT } from '../../../../services/games-host/src/audio-output.js';

type AppWindow = Window & { __reconnect: () => void };
type GameWindow = Window & { __ended: number };

/*
 * #4325: the app reconnects when a frame's delayed bootstrap may have missed the load-time port. A frame that already
 * took that port ignores the new one, and the app had closed the old one: silence, and no `ended` event ever again.
 */
const servers: Server[] = [];
test.afterAll(() => {
  for (const server of servers) server.close();
});

const serve = (routes: Record<string, [string, string]>) =>
  new Promise<string>((resolve) => {
    const server = createServer((request, response) => {
      const route = routes[new URL(request.url ?? '/', 'http://x').pathname];
      if (!route) return response.writeHead(404).end();
      response.writeHead(200, { 'content-type': route[1] }).end(route[0]);
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`));
  });

/** The app page with a game frame; `script` is whether the frame has its audio script before it loads. */
async function open(page: Page, script: boolean) {
  const hostBundle = (
    await build({
      entryPoints: [fileURLToPath(new URL('../../src/audio-output.ts', import.meta.url))],
      bundle: true,
      format: 'esm',
      write: false,
    })
  ).outputFiles[0]!.text;
  const game = await serve({
    '/game.html': [`<!doctype html>${script ? '<script src="/shim.js"></script>' : ''}<body></body>`, 'text/html'],
    '/shim.js': [AUDIO_OUTPUT, 'text/javascript'],
  });
  const gameOrigin = game.replace('127.0.0.1', 'localhost');
  const app = await serve({
    '/': [
      `<!doctype html><button id="tap">tap</button><script type="module">
${hostBundle}
const context = new AudioContext();
document.getElementById('tap').addEventListener('click', () => {
  context.resume();
  const iframe = document.createElement('iframe');
  const output = hostAudioOutput(iframe, { context, destination: context.destination });
  window.__reconnect = () => output.reconnect();
  iframe.addEventListener('load', () => (window.__loaded = true));
  iframe.src = '${gameOrigin}/game.html?audioOutput=host';
  document.body.append(iframe);
});
</script>`,
      'text/html',
    ],
  });
  await page.goto(app);
  await page.click('#tap');
  await page.waitForFunction(() => (window as unknown as { __loaded?: boolean }).__loaded);
  return { frame: page.frames()[1]!, gameOrigin };
}

/** A short sound in the game, whose `ended` only the app's report can fire. */
const play = () => {
  const context = new AudioContext();
  void context.resume();
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, 4_410, 44_100);
  source.connect(context.destination);
  (window as unknown as GameWindow).__ended = 0;
  source.onended = () => ((window as unknown as GameWindow).__ended += 1);
  source.start(0);
};

for (const [name, script] of [
  ['a frame that already took the load-time port', true],
  ['a frame whose audio script arrives after it loaded', false],
] as const)
  test(`${name} hears its sounds end after a reconnect`, async ({ page }) => {
    const { frame, gameOrigin } = await open(page, script);
    if (!script) await frame.addScriptTag({ url: `${gameOrigin}/shim.js` });
    await page.evaluate(() => (window as unknown as AppWindow).__reconnect());
    await page.waitForTimeout(300);
    await frame.evaluate(play);
    await expect.poll(() => frame.evaluate(() => (window as unknown as GameWindow).__ended)).toBe(1);
  });
