import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import sharp from 'sharp';

import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
// Six stills of the editor on software GL take most of this budget.
test.setTimeout(600_000);

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const names = ['Barbarian', 'Druid', 'Engineer', 'Knight', 'Mage', 'Ranger', 'Rogue', 'Rogue Hooded'];
const characters = names.map((title) => {
  const id = title.toLowerCase().replaceAll(' ', '_');
  return {
    id,
    title,
    kind: 'model',
    pack: { id: 'characters', title: 'Characters' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game', 'style-reference'], attribution: null },
    previews: { thumb: `/api/catalog/media/review/${id}.png` },
    usedIn: [],
  };
});
const tops = [
  ['visual', 'Visual', 2140],
  ['audio', 'Audio', 860],
  ['animation', 'Animation', 310],
  ['tools', 'Tools', 12],
].map(([id, label, count]) => ({ id, label, count, packs: 3, samples: characters.slice(0, 4) }));

async function installRoutes(page: Page) {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css; charset=utf-8', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me/commands**', (route) => json(route, { commands: [], sessions: [] }));
  await page.route('**/api/v1/me/core-commands', (route) => json(route, { commands: [], targets: [] }));
  await page.route('**/api/v1/me/executor/thread', (route) => json(route, {}, 403));
  await page.route('**/api/v1/energy', (route) =>
    json(route, { level: 'limited', preference: 'balanced', windows: [], services: [] }),
  );
  await page.route('**/api/v1/games/game/branches', (route) => json(route, { branches: [] }));
  await page.route('**/api/v1/games', (route) => json(route, { games: [] }));
  await page.route('**/api/v1/budget/status', (route) => json(route, { unitLabel: 'coins' }));
  const saved: Array<{ path: string; body: unknown }> = [];
  await page.route('**/api/v1/games/game/assets/allowlist**', (route) => {
    const request = route.request();
    if (request.method() === 'POST')
      saved.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    return json(route, { ok: true, assets: [] });
  });
  await page.route('**/api/catalog/style-families', (route) => json(route, []));
  await page.route('**/api/catalog/browser', (route) => {
    const { path = [] } = route.request().postDataJSON() as { path?: string[] };
    return path.length
      ? json(route, { trail: [{ id: 'visual', label: 'Visual' }], categories: [], packs: {}, assets: characters })
      : json(route, { trail: [], categories: tops, packs: {}, assets: [], nextCursor: null });
  });
  // Review stills may point OGM_E2E_ASSET_MEDIA at real renders; the test itself only needs a picture.
  const media = process.env.OGM_E2E_ASSET_MEDIA; // eslint-disable-line no-restricted-properties -- local review stills only
  const stand = await sharp({ create: { width: 256, height: 256, channels: 3, background: '#6b7a8f' } })
    .png()
    .toBuffer();
  await page.route('**/api/catalog/media/review/*', async (route) => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1)!;
    const body = media ? await readFile(join(media, file)).catch(() => stand) : stand;
    return route.fulfill({ contentType: 'image/png', body });
  });
  return saved;
}

test('reviews one asset with its picture and a selection in one window from the editor chat', async ({
  page,
  hasTouch,
}, testInfo) => {
  const size = hasTouch ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  await page.setViewportSize(size);
  const saved = await installRoutes(page);
  const shot = async (name: string) =>
    testInfo.attach(name, {
      body: await page.screenshot({ path: testInfo.outputPath(`${name.replaceAll(' ', '-')}.png`) }),
      contentType: 'image/png',
    });
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.edit-workspace')).toBeVisible();
  await page.getByRole('button', { name: 'Chat' }).click();
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  await composer.getByRole('button', { name: 'Add assets' }).click();
  const drawer = page.getByRole('dialog', { name: 'Add assets' });
  await drawer.getByRole('button', { name: 'All assets' }).click();

  // The top categories show line icons, not pictures.
  for (const { label, count } of tops) {
    const card = drawer.getByRole('button', { name: `${label}, ${count} assets` });
    await expect(card.locator('.catalogue-image-fallback svg')).toBeVisible();
    await expect(card.locator('img')).toHaveCount(0);
  }
  await shot('catalogue');

  await drawer.getByRole('button', { name: /^Visual,/u }).click();
  await drawer.getByRole('button', { name: 'Review Knight', exact: true }).click();
  let review = page.getByRole('dialog', { name: 'Knight' });
  await review.getByRole('button', { name: 'Thumbs up' }).click();
  const picture = review.locator('.asset-browser-review-previews[data-count="one"] img');
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await shot('thumbs up');
  await review.getByRole('button', { name: 'Done' }).click();

  await drawer.getByRole('button', { name: 'Review Barbarian', exact: true }).click();
  review = page.getByRole('dialog', { name: 'Barbarian' });
  await review.getByRole('button', { name: 'Thumbs down' }).click();
  await review.getByRole('textbox', { name: 'Note' }).fill('Too bulky for this game');
  await shot('thumbs down with a note');
  await review.getByRole('button', { name: 'Done' }).click();

  for (const name of ['Druid', 'Mage', 'Ranger'])
    await drawer.getByRole('checkbox', { name: `Select ${name}` }).click();
  await expect(drawer.locator('.catalogue-licence')).toHaveCount(0);
  const bar = drawer.getByRole('group', { name: 'Asset selection' });
  // The same bar as on every other screen.
  for (const name of ['Clear', 'Thumbs up on', 'Thumbs down on', 'Add a note to'])
    await expect(bar.getByRole('button', { name: `${name} the selection` })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Attach to chat' })).toBeVisible();
  await shot('several selected');

  await bar.getByRole('button', { name: 'Add a note to the selection' }).click();
  review = page.getByRole('dialog', { name: '3 selected' });
  await expect(review.locator('.asset-browser-review-previews img')).toHaveCount(3);
  await review.getByRole('button', { name: 'Thumbs up' }).click();
  await review.getByRole('textbox', { name: 'Note' }).fill('Good for the village');
  await shot('selection review');
  await review.getByRole('button', { name: 'Done' }).click();
  await expect(bar).toBeHidden();
  await expect(drawer.getByRole('status', { name: '4 thumbs up, 1 thumbs down, 4 notes' })).toBeVisible();
  await shot('selection in the totals');

  await drawer.getByRole('checkbox', { name: 'Select Engineer' }).click();
  await bar.getByRole('button', { name: 'Add a note to the selection' }).click();
  await page.getByRole('dialog', { name: '1 selected' }).getByRole('button', { name: 'Done' }).click();
  await expect(drawer).toBeHidden();
  const tags = composer.getByLabel('Tagged assets', { exact: true });
  await expect(tags.locator('.ogm-glass-asset-chip')).toHaveCount(6);
  // Six are one stack, which opens the list of all with what was said about each.
  await composer.getByRole('button', { name: /^Review .+ \+ 5 more$/u }).click();
  const all = page.getByRole('dialog', { name: 'Ratings' });
  await expect(all.getByRole('button', { name: /^Thumbs up/u, pressed: true })).toHaveCount(4);
  await expect(all.getByRole('button', { name: /^Thumbs down/u, pressed: true })).toHaveCount(1);
  await expect(all.getByRole('textbox', { name: 'Note on Barbarian' })).toHaveValue('Too bulky for this game');
  await shot('the stack opened');
  expect(saved).toEqual([
    {
      path: '/api/v1/games/game/assets/allowlist',
      body: { ids: expect.arrayContaining(['knight', 'druid', 'mage', 'ranger']) },
    },
    {
      path: '/api/v1/games/game/assets/allowlist/dislikes',
      body: { ids: ['barbarian'], note: 'Too bulky for this game', source: 'Chat' },
    },
  ]);
});
