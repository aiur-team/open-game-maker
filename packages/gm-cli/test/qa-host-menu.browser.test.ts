import { launch } from '@ogm/gm-verify';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { checkHostMenu } from '../src/qa-host-menu.js';

let browser: Awaited<ReturnType<typeof launch>>;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser.close();
});

const over = (id: string, html: string) =>
  `<div id="${id}" style="position:fixed;inset:0;z-index:9;background:#222">${html}</div>`;
async function check(menuHidden: boolean, cover: string, ...first: (string | undefined)[]) {
  const page = await (await browser.newContext({ hasTouch: true })).newPage();
  await page.setContent(`<button id="menu" ${menuHidden ? 'hidden' : ''}>Menu</button>
<div class="game-frame"><iframe srcdoc="<button>Play</button>"></iframe></div>${cover}`);
  return checkHostMenu(page, first.length ? first[0] : 'Play', () => false, { titleMs: 4_000, tapMs: 1_000 });
}

it('leaves a stored match that came back, then finds the menu button', async () => {
  const restart = `document.querySelector('#held').remove(); document.querySelector('#menu').hidden = false`;
  await check(true, over('held', `<button data-part="restart" onclick="${restart}">Restart</button>`));
}, 60_000);

it('still fails a covered and a missing menu button', async () => {
  await expect(check(false, over('cover', ''))).rejects.toThrow('the host menu button is covered or not actionable');
  await expect(check(true, '')).rejects.toThrow('the host menu button is missing');
}, 60_000);

it('checks the menu of a game that starts without a title', async () => {
  await check(false, '', undefined);
  await expect(check(true, '', undefined)).rejects.toThrow('the host menu button is missing');
}, 60_000);

it("tells the app's menu button from one the game draws", async () => {
  const own = '<button data-action="menu" aria-label="Menu" style="position:fixed;right:0;bottom:0">≡</button>';
  await check(false, own);
  await expect(check(true, own)).rejects.toThrow('the host menu button is missing');
}, 60_000);
