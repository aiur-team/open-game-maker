import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import { inspectHostZones, inspectHudText } from '../app-capture/hud-dom.js';
import { GPU_ARGS, SOFTWARE_ARGS } from '../src/browser.js';
import { hudProblems } from '../src/hud.js';

it('reads HUD text size, backing and the host controls over the game', async () => {
  const browser = await chromium.launch({ args: process.env.GM_VERIFY_SOFTWARE_GL === '1' ? SOFTWARE_ARGS : GPU_ARGS });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(`<style>body { margin: 0; background: #000 } canvas { position: absolute; inset: 0; width: 100%; height: 100% }
      #hud { position: absolute; inset: 0; pointer-events: none } p { position: absolute; margin: 0 }</style>
      <canvas></canvas><div id="hud">
        <p id="plate" style="left:150px;top:20px;font-size:18px;color:#fff;background:rgba(0,0,0,.8)">Score 120</p>
        <p id="bare" style="left:20px;top:300px;font-size:18px;color:#fff">Open chest</p>
        <p id="tiny" style="left:20px;top:400px;font-size:11px;color:#fff;text-shadow:0 0 2px #000">x3</p>
      </div>
      <div class="game-frame"><iframe></iframe><div><button data-action="jump" aria-label="Jump"
        style="position:absolute;left:300px;top:740px;width:64px;height:64px"></button></div></div>
      <button aria-label="Menu" style="position:absolute;left:330px;top:12px;width:50px;height:50px"></button>`);
    const { texts, truncated } = await page.evaluate(inspectHudText);
    expect(truncated).toBe(false);
    expect(texts.map((item) => [item.text, item.outlined, item.layers.length])).toEqual([
      ['Score 120', false, 1],
      ['Open chest', false, 0],
      ['x3', true, 0],
    ]);
    const zones = await page.evaluate(inspectHostZones);
    expect(zones.map((zone) => zone.name)).toEqual(['Jump', 'Menu']);
    const problems = hudProblems(texts, zones);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/"Open chest" contrast .* over the scene/u);
    expect(problems[1]).toMatch(/"x3" is 11\.0 px/u);
    await page.locator('#plate').evaluate((element) => (element.style.left = '320px'));
    expect(hudProblems((await page.evaluate(inspectHudText)).texts, zones)).toContain(
      'text "Score 120" is under the host\'s Menu control',
    );
    // A scaled or faded wrapper shrinks and fades what the player sees, not the computed style.
    await page.evaluate(() =>
      document.body.insertAdjacentHTML(
        'beforeend',
        `<div style="position:absolute;left:20px;top:500px;transform:scale(.5);transform-origin:0 0"><p style="font-size:20px;color:#fff;background:#000">Lives</p></div>
        <div style="position:absolute;left:20px;top:600px;opacity:.15"><p style="font-size:20px;color:#fff;background:#000">Gold</p></div>`,
      ),
    );
    const later = hudProblems((await page.evaluate(inspectHudText)).texts, []);
    expect(later).toContain('text "Lives" is 10.0 px, below 16 px');
    expect(later.some((problem) => /"Gold" contrast/u.test(problem))).toBe(true);
    expect(await page.evaluate(() => document.querySelectorAll('style').length)).toBe(1);
  } finally {
    await browser.close();
  }
});
