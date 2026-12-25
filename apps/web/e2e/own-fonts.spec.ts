import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';

// #4015: the app serves its own fonts, so a visit asks Google for nothing and no page waits for a font.
const GOOGLE_FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//u;

async function watchFonts(page: Page) {
  const google: string[] = [];
  const own: string[] = [];
  page.on('request', (request) => {
    if (GOOGLE_FONTS.test(request.url())) google.push(request.url());
    else if (request.url().endsWith('.woff2')) own.push(new URL(request.url()).pathname);
  });
  await page.route(GOOGLE_FONTS, (route) => route.abort());
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await installFrameAssetApi(page);
  return { google, own };
}

/** The app's own faces as the browser sees them, after the fonts the screen asked for have arrived. */
const faces = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].map((face) => ({
      family: face.family.replaceAll('"', ''),
      display: face.display,
      status: face.status,
    }));
  });

for (const [name, path] of [
  ['title page', '/'],
  ['game page', '/g/game'],
] as const) {
  test(`a visit to the ${name} takes its fonts from the app and none from Google`, async ({ page }) => {
    const requests = await watchFonts(page);
    await page.goto(path);
    await page.waitForLoadState('load');
    expect(requests.google).toEqual([]);
    await expect.poll(() => requests.own.length).toBeGreaterThan(0);

    const found = await faces(page);
    await expect(page.locator('link[href*="fonts.g"]')).toHaveCount(0);
    expect(new Set(found.map((face) => face.family))).toEqual(
      new Set(['Fredoka', 'Nunito', 'Press Start 2P', 'Bungee', 'Creepster', 'Lilita One', 'Russo One']),
    );
    expect(found.filter((face) => face.display !== 'swap')).toEqual([]);
    // A missing or broken file would leave the page in its fallback font without any other sign.
    expect(found.filter((face) => face.status === 'error')).toEqual([]);
    expect(found.filter((face) => face.status === 'loaded')).not.toEqual([]);
    // Only what an English screen shows: the latin files of the two interface families, and no other subset or family.
    expect(
      requests.own.filter((file) => !/^\/assets\/(fredoka|nunito)-latin-wght-normal-[\w-]+\.woff2$/u.test(file)),
    ).toEqual([]);
  });
}

test('the title page shows its text while its fonts are still on the way', async ({ page }) => {
  await watchFonts(page);
  let held = 0;
  await page.route('**/*.woff2', () => {
    held += 1; /* never answered */
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => held).toBeGreaterThan(0);
  await expect(page.getByRole('button').first()).toBeVisible();
  // Playwright counts text that is hidden for a loading font as visible; `swap` is what shows it in the fallback font.
  const waiting = await page.evaluate(() =>
    [...document.fonts].filter((face) => face.status === 'loading').map((face) => face.display),
  );
  expect(new Set(waiting)).toEqual(new Set(['swap']));
});
