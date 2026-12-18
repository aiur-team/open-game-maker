import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

// Kevin 2026-12-17 ("where is there duplicate chat?"): every chat under Live voice is unseen, and only for the call.
const assets = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const css = readdirSync(assets)
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(assets + file, 'utf8'))
  .join('\n');

test('Live voice hides the chat surfaces under it and nothing else', async ({ page }) => {
  await page.setContent(`<style>${css}</style>
    <div id="root">
      <aside class="build-chat-dock"><aiur-composer></aiur-composer></aside>
      <section class="talk-chat"><aiur-composer></aiur-composer></section>
      <div class="external-chat"><aiur-composer></aiur-composer></div>
      <p id="page">Page</p>
    </div>
    <div class="ogm-glass-scrim" id="sheet"><section><aiur-composer></aiur-composer></section></div>
    <div class="ogm-glass-scrim" id="settings"><section>No chat</section></div>`);
  const visibility = () =>
    page.evaluate(() =>
      ['.build-chat-dock', '.talk-chat', '.external-chat', '#page', '#sheet', '#settings'].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).visibility,
      ),
    );
  const allVisible = Array(6).fill('visible');
  expect(await visibility()).toEqual(allVisible);

  await page.evaluate(() => {
    const scrim = document.createElement('div');
    scrim.className = 'ogm-glass-scrim ogm-voice-scrim';
    scrim.innerHTML = '<section><aiur-composer></aiur-composer></section>';
    document.body.append(scrim);
  });
  expect(await visibility()).toEqual(['hidden', 'hidden', 'hidden', 'visible', 'hidden', 'visible']);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.ogm-voice-scrim')!).visibility)).toBe(
    'visible',
  );

  await page.evaluate(() => document.querySelector('.ogm-voice-scrim')!.remove());
  expect(await visibility()).toEqual(allVisible);
});
