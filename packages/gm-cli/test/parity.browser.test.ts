import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { captureDesign, serveDesign } from '../src/look/parity-design.js';
import { captureLive } from '../src/look/parity-live.js';
import { parityImage } from '../src/look/parity-parts.js';
import { image } from '../src/look/score.js';

it('captures the design and the ready scenario in WebKit at the same viewport', async () => {
  const { acquireSlot, launchWebkit, serveStatic } = await import('@ogm/gm-verify');
  const temp = mkdtempSync(join(tmpdir(), 'parity-browser-'));
  const designDir = join(temp, 'design'),
    gameDir = join(temp, 'game'),
    shellDir = join(temp, 'shell');
  for (const dir of [designDir, gameDir, shellDir]) mkdirSync(dir);
  writeFileSync(
    join(designDir, 'index.html'),
    `<style>body{margin:0}div{position:absolute;left:10px;top:20px;width:30px;height:40px;background:red}</style><div data-part="board"></div>
    <span data-host style="position:absolute;right:0;bottom:0;width:60px;height:60px;background:blue"></span>`,
  );
  writeFileSync(
    join(gameDir, 'index.html'),
    /* Like a match countdown, the board is dealt one second of game time after the first frame. */
    `<style>body{margin:0}div{position:absolute;left:10px;top:20px;width:30px;height:40px;background:red}</style><script>
    window.__gmScenario = 'arena'; let dealt = false;
    window.__gmParts = () => (dealt ? {board:{x:10,y:20,w:30,h:40}} : {});
    window.addEventListener('message', event => {
      const start = performance.now();
      const frame = () => {
        if (performance.now() - start < 1000) return requestAnimationFrame(frame);
        dealt = true; document.body.append(document.createElement('div'));
      };
      requestAnimationFrame(frame);
      event.ports[0].postMessage({t:'load.frame'});
    });
  </script>`,
  );
  const game = await serveStatic(gameDir);
  writeFileSync(
    join(shellDir, 'index.html'),
    `<style>body{margin:0}iframe{border:0;width:100vw;height:100vh}button{position:fixed;left:0;top:0;width:80px;height:40px}</style><iframe src="${game.url}g/local/local/"></iframe><button>Pause</button><script>
    document.querySelector('iframe').onload = () => { const channel = new MessageChannel(); channel.port1.onmessage = () => {}; document.querySelector('iframe').contentWindow.postMessage('start','*',[channel.port2]); };
  </script>`,
  );
  const shell = await serveStatic(shellDir);
  const design = await serveDesign(designDir);
  const published = createServer((request, response) => {
    /* The QA account plays the game but does not own it, so only the per-build provenance read answers. */
    if (request.url === '/api/v1/games/actual/builds') {
      response.statusCode = 403;
      response.end(JSON.stringify({ error: 'not_owner' }));
    } else if (request.url === '/api/v1/games/actual/builds/build123/provenance') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ id: 'build123', gitSha: 'a'.repeat(40), status: 'tested' }));
    } else {
      response.setHeader('content-type', 'text/html');
      response.end(`<iframe style="border:0;width:390px;height:844px" src="${game.url}g/actual/build123/"></iframe><script>
        document.querySelector('iframe').onload = () => { const channel = new MessageChannel(); channel.port1.onmessage = () => {}; document.querySelector('iframe').contentWindow.postMessage('start','*',[channel.port2]); };
      </script>`);
    }
  });
  await new Promise<void>((done) => published.listen(0, '127.0.0.1', done));
  const publishedUrl = `http://127.0.0.1:${(published.address() as AddressInfo).port}/play/slug`;
  const slot = await acquireSlot();
  let browser: Awaited<ReturnType<typeof launchWebkit>> | undefined;
  try {
    browser = await launchWebkit();
    const mock = await captureDesign(browser, design.url, 390, 844);
    const early = await captureLive(browser, shell.url, 390, 844, 'arena');
    expect(early.parts.board).toBeUndefined();
    const live = await captureLive(browser, shell.url, 390, 844, 'arena', undefined, undefined, undefined, 1500);
    expect(mock.parts.board).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(mock.assetsVerified).toBe(true);
    expect(Object.keys(mock.assets)).toContain('/');
    expect(live.parts.board).toEqual(mock.parts.board);
    /* Each side draws its own host chrome; with it hidden the game matches the design exactly. */
    const whole = { x: 0, y: 0, w: 390, h: 844 };
    expect(parityImage(await image(mock.image), await image(live.image), whole).pass).toBe(false);
    expect(parityImage(await image(mock.game), await image(live.game), whole)).toMatchObject({
      ssim: 1,
      meanColour: 0,
    });
    await expect(captureLive(browser, shell.url, 390, 844, 'wrong')).rejects.toThrow('did not start');
    expect(
      (await captureLive(browser, publishedUrl, 390, 844, 'arena', undefined, 'build123', 'a'.repeat(40)))
        .buildVerified,
    ).toBe(true);
    expect(
      (await captureLive(browser, publishedUrl, 390, 844, 'arena', undefined, 'build123', 'b'.repeat(40)))
        .buildVerified,
    ).toBe(false);
  } finally {
    await browser?.close();
    await design.close();
    await shell.close();
    await game.close();
    await new Promise<void>((done) => published.close(() => done()));
    slot.release();
    rmSync(temp, { recursive: true, force: true });
  }
});
