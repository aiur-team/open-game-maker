import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { AUDIO_OUTPUT } from '../../../../services/games-host/src/audio-output.js';

/*
 * Kevin 12-23: "the sound just stopped ... until refresh". During play every tap lands in the cross-origin game frame,
 * so the app page, which owns the only running AudioContext, never sees one. Once a call, a notification or a trip to
 * another app stopped that context, nothing during play restarted it. The frame now reports such a tap to the host.
 */
test('a tap inside the game frame restarts the app context that an interruption stopped', async ({ browser }) => {
  const hostBundle = (
    await build({
      entryPoints: [fileURLToPath(new URL('../../src/audio-output.ts', import.meta.url))],
      bundle: true,
      format: 'esm',
      write: false,
    })
  ).outputFiles[0]!.text;
  const servers: Server[] = [];
  const serve = (routes: Record<string, [string, Record<string, string>]>) =>
    new Promise<string>((resolve) => {
      const server = createServer((request, response) => {
        const route = routes[new URL(request.url ?? '/', 'http://x').pathname];
        if (!route) return response.writeHead(404).end();
        response.writeHead(200, route[1]).end(route[0]);
      });
      servers.push(server);
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`));
    });
  try {
    const game = await serve({
      '/game.html': [
        `<!doctype html><script src="/shim.js"></script><body style="margin:0;height:100vh;background:#123"></body>`,
        { 'content-type': 'text/html', 'content-security-policy': 'sandbox allow-scripts' },
      ],
      '/shim.js': [AUDIO_OUTPUT, { 'content-type': 'text/javascript' }],
    });
    const app = await serve({
      '/': [
        `<!doctype html><body style="margin:0"><button id="tap">tap</button><script type="module">
${hostBundle}
const context = new AudioContext();
window.__context = context;
window.__gestures = 0;
document.getElementById('tap').addEventListener('click', () => {
  context.resume();
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'width:300px;height:300px;border:0';
  hostAudioOutput(iframe, {
    context,
    destination: context.destination,
    onGesture: () => { window.__gestures += 1; context.resume(); },
  });
  iframe.src = '${game.replace('127.0.0.1', 'localhost')}/game.html?audioOutput=host';
  document.body.append(iframe);
});
</script>`,
        { 'content-type': 'text/html' },
      ],
    });
    const page = await browser.newPage();
    await page.goto(app);
    await page.click('#tap');
    await page.waitForFunction(() => (window as unknown as { __context: AudioContext }).__context.state === 'running');
    const frame = page.locator('iframe');
    await frame.waitFor();
    await expect.poll(() => page.frames().length).toBe(2);
    // The frame's script has its port once the host's clock reaches it.
    await page.waitForTimeout(500);

    // A tap while the sound plays sends nothing.
    await frame.click({ position: { x: 150, y: 150 } });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { __gestures: number }).__gestures)).toBe(0);

    await page.evaluate(() => (window as unknown as { __context: AudioContext }).__context.suspend());
    await page.waitForTimeout(400);
    await frame.click({ position: { x: 150, y: 150 } });

    await expect.poll(() => page.evaluate(() => (window as unknown as { __gestures: number }).__gestures)).toBe(1);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __context: AudioContext }).__context.state))
      .toBe('running');
  } finally {
    for (const server of servers) server.close();
  }
});
