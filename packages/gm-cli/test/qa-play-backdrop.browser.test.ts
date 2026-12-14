import { afterAll, beforeAll, expect, it } from 'vitest';
import { launchWebkit } from '@ogm/gm-verify';
import { disableBackdropFilter } from '../src/qa-play-frame-rate.js';

const glass =
  '<div class="glass" style="backdrop-filter:blur(30px);-webkit-backdrop-filter:blur(30px)"></div>' +
  '<style>.glass{width:100px;height:100px}</style>';

let browser: Awaited<ReturnType<typeof launchWebkit>>;
beforeAll(async () => {
  browser = await launchWebkit();
});
afterAll(async () => {
  await browser?.close();
});

/*
 * #2131: software WebKit drawing Blobs' glass starved every post-publish play check, so it never reached a verdict.
 * The check's browser must draw no backdrop-filter anywhere a game puts one: the shell page and the game's iframe.
 */
it('turns off backdrop-filter in the page and in the game iframe', async () => {
  const context = await browser.newContext();
  await context.addInitScript(disableBackdropFilter);
  const page = await context.newPage();
  await page.route('http://play.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: route.request().url().endsWith('/game')
        ? glass
        : `${glass}<iframe class="game-frame" src="/game"></iframe>`,
    }),
  );
  await page.goto('http://play.test/');
  const filter = (element: Element) => getComputedStyle(element).backdropFilter;
  expect(await page.locator('.glass').evaluate(filter)).toBe('none');
  expect(await page.frameLocator('.game-frame').locator('.glass').evaluate(filter)).toBe('none');
  await context.close();
});

it('leaves glass on without the init script, so the test above measures the script', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route('http://play.test/**', (route) => route.fulfill({ contentType: 'text/html', body: glass }));
  await page.goto('http://play.test/');
  expect(await page.locator('.glass').evaluate((element) => getComputedStyle(element).backdropFilter)).toBe(
    'blur(30px)',
  );
  await context.close();
});
