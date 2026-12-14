import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { captureDesign, serveDesign } from '../src/look/parity-design.js';
import { captureLive } from '../src/look/parity-live.js';
import { parityImage } from '../src/look/parity-parts.js';
import { image } from '../src/look/score.js';

/* An idle sprite: four 100 ms steps that move a block, as a pack sheet's frames do. Live and design start it at different real times. */
const sprite = `<style>body{margin:0;background:#000}i{position:absolute;left:0;top:0;width:40px;height:40px;background:red;animation:idle .4s steps(4) infinite}@keyframes idle{to{transform:translateX(160px)}}</style><i></i>`;

it('freezes design and live animations on one clock and hides the whole design host layer', async () => {
  const { acquireSlot, launchWebkit, serveStatic } = await import('@ogm/gm-verify');
  const temp = mkdtempSync(join(tmpdir(), 'parity-clock-'));
  const designDir = join(temp, 'design'),
    gameDir = join(temp, 'game'),
    shellDir = join(temp, 'shell');
  for (const dir of [designDir, gameDir, shellDir]) mkdirSync(dir);
  /* The host wrapper is marked; its button sets its own visibility and carries a part, as an artboard's copy might. */
  writeFileSync(
    join(designDir, 'index.html'),
    `${sprite}<div data-part="board" style="position:absolute;left:10px;top:100px;width:30px;height:40px;background:#00f"></div>
    <div data-host style="position:absolute;inset:0"><b data-part="menu" style="visibility:visible;position:absolute;right:0;top:0;width:48px;height:48px;background:#fff"></b></div>`,
  );
  writeFileSync(
    join(gameDir, 'index.html'),
    `${sprite}<div style="position:absolute;left:10px;top:100px;width:30px;height:40px;background:#00f"></div><script>
    window.__gmScenario = 'idle'; window.__gmParts = () => ({board:{x:10,y:100,w:30,h:40}});
    window.addEventListener('message', event => setTimeout(() => event.ports[0].postMessage({t:'load.frame'}), 250));
  </script>`,
  );
  const game = await serveStatic(gameDir);
  writeFileSync(
    join(shellDir, 'index.html'),
    `<style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style><iframe src="${game.url}g/local/local/"></iframe><script>
    document.querySelector('iframe').onload = () => { const channel = new MessageChannel(); channel.port1.onmessage = () => {}; document.querySelector('iframe').contentWindow.postMessage('start','*',[channel.port2]); };
  </script>`,
  );
  const shell = await serveStatic(shellDir);
  const design = await serveDesign(designDir);
  const slot = await acquireSlot();
  let browser: Awaited<ReturnType<typeof launchWebkit>> | undefined;
  try {
    browser = await launchWebkit();
    const whole = { x: 0, y: 0, w: 390, h: 844 };
    for (const ms of [0, 250]) {
      const clock = { time: Date.parse('2026-12-06T12:00:00Z'), ms };
      const mock = await captureDesign(browser, design.url, 390, 844, clock);
      const live = await captureLive(
        browser,
        shell.url,
        390,
        844,
        'idle',
        undefined,
        undefined,
        undefined,
        ms,
        clock.time,
      );
      /* The host's menu is not a game part, so the game is not asked for it. */
      expect(Object.keys(mock.parts)).toEqual(['board']);
      /* Same frame of the loop on both sides, whatever real time each capture took, and no host drawing left. */
      expect(parityImage(await image(mock.game), await image(live.game), whole)).toMatchObject({
        ssim: 1,
        meanColour: 0,
      });
    }
    /* Frame 0 and frame 2 differ, so the comparison above would catch a phase mismatch. */
    const at = async (ms: number) => image((await captureDesign(browser!, design.url, 390, 844, { time: 0, ms })).game);
    expect(parityImage(await at(0), await at(250), whole).pass).toBe(false);
  } finally {
    await browser?.close();
    await design.close();
    await shell.close();
    await game.close();
    slot.release();
    rmSync(temp, { recursive: true, force: true });
  }
});
