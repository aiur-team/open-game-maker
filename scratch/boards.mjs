// Draws the approved boards from the repo's own files, so they can stand beside the app. Usage: node boards.mjs <out folder>
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire('/home/user/wt/3791b/apps/web/package.json')('@playwright/test');
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const project = 'file:///home/user/wt/3791b/docs/design/ux-canvas/project/';
const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
async function shot(name, file, width, height, act) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.goto(project + file, { waitUntil: 'load', timeout: 20_000 }).catch((error) => console.log(name, error.message.split('\n')[0]));
  await page.waitForTimeout(1200);
  /* The stand-in gives an imported part a fixed height; on the canvas the box takes the room it needs, upwards. */
  await page.evaluate(() => { const host = document.querySelector('.cwrap')?.parentElement; if (host) host.style.height = 'auto'; });
  try { await act?.(page); } catch (error) { console.log(name, 'act:', error.message.split('\n')[0]); }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name, await page.evaluate(() => {
    const box = document.querySelector('.cbox')?.getBoundingClientRect();
    return JSON.stringify({ fonts: [...new Set([...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family))], box: box && [box.left, box.top, box.right, box.bottom].map(Math.round) });
  }));
  await page.close();
}
const type = async (page) => {
  await page.locator('.cbox input.in').first().fill('Make the torches warmer', { timeout: 3000 });
  await page.evaluate(() => document.activeElement?.blur());
};
const speak = (page) => page.locator('.cbox button.mic').first().click({ timeout: 3000 });
for (const [size, file, width, height] of [
  ['phone', 'AgentChat.dc.html', 390, 844],
  ['editor-phone', 'V2CellarArena.dc.html', 390, 844],
  ['editor-side', 'V2CellarArenaLandscape.dc.html', 844, 390],
  ['editor-computer', 'V2CellarArenaDesktop.dc.html', 1440, 900],
]) {
  await shot(`board-${size}`, file, width, height);
  await shot(`board-${size}-one`, file, width, height, type);
  await shot(`board-${size}-several`, file, width, height, speak);
}
await browser.close();
