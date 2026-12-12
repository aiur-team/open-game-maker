import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

test.use({ serviceWorkers: 'block' });

const empty = { artists: [], styles: [], packs: [], subpacks: [] };
const scopeView = {
  scope: { version: 1, include: empty, exclude: empty },
  artists: [{ id: 'kenney', label: 'Kenney', packs: 1, assets: 1 }],
  styles: [],
  packs: [],
};

test.beforeEach(async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/telemetry/client-events', (route) => route.fulfill({ status: 204 }));
});

test('artist cards still share a row above the compact breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 541, height: 844 });
  await page.route('**/api/v1/games/game/assets/scope', (route) =>
    route.fulfill({
      json: {
        ...scopeView,
        artists: [...scopeView.artists, { id: 'kaykit', label: 'KayKit', packs: 1, assets: 1 }],
      },
    }),
  );
  await page.goto('/g/game/assets/scope?test', {
    waitUntil: 'domcontentloaded',
  });
  const artists = page.getByRole('region', { name: 'Artists' }).getByRole('button');
  await expect(artists).toHaveCount(2);
  const tops = await artists.evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().top));
  expect(tops[0]).toBe(tops[1]);
});

test('owner can edit the scope when the game design fails', async ({ page }) => {
  await page.route('**/api/v1/games/game/branches/main/design*', (route) => route.fulfill({ status: 503 }));
  await page.route('**/api/v1/games/game/assets/scope', (route) => route.fulfill({ json: scopeView }));
  await page.goto('/g/game/assets/scope?test', {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: 'Kenney, 1 pack' }).click();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('owner can retry a cold catalogue and edit an empty scope', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/v1/games/game/assets/scope', (route) => {
    reads++;
    return reads <= 2
      ? route.fulfill({ status: 503, json: { error: 'catalog_unavailable' } })
      : route.fulfill({ json: scopeView });
  });
  await page.goto('/g/game/assets/scope?test', {
    waitUntil: 'domcontentloaded',
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: 'Kenney, 1 pack' }).click();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeEnabled();
});

test('non-owner gets an access message and can leave the screen', async ({ page }) => {
  await page.route('**/api/v1/games/game', (route) =>
    route.fulfill({
      json: {
        id: 'game',
        title: 'Sample',
        ownerId: 'someone-else',
        canEdit: false,
        visibility: 'listed',
      },
    }),
  );
  await page.goto('/g/game/assets/scope?test', {
    waitUntil: 'domcontentloaded',
  });
  await expect(page.getByRole('alert').filter({ hasText: 'You do not have access' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save asset scope' })).toBeDisabled();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/g\/game(?:\?.*)?$/);
});

test('R10 scope cards reflow and round-trip included, excluded and cleared choices', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'One browser session covers both signed sizes.');
  test.setTimeout(240_000);
  let saved = scopeView.scope as {
    version: number;
    include: Record<keyof typeof empty, string[]>;
    exclude: Record<keyof typeof empty, string[]>;
  };
  const artists = ['kenney', 'kaykit', 'smallscaleint', 'quaternius', 'leartes'].map((id) => ({
    id,
    label: id,
    packs: 1,
    assets: 1,
  }));
  const packs = artists.map(({ id }) => ({
    id: `${id}-kit`,
    title: `${id} kit`,
    artist: id,
    styles: id === 'kenney' ? ['kenney-lowpoly-3d'] : [],
    subpacks: [],
    assets: 1,
    previews: { thumb: `/api/catalog/assets/${id}/media/thumb` },
  }));
  await page.route('**/api/catalog/assets/*/media/thumb', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  );
  await page.route('**/api/v1/games/game/assets/scope', (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON().scope;
      return route.fulfill({ json: { scope: saved } });
    }
    return route.fulfill({
      json: {
        scope: saved,
        artists,
        styles: [
          {
            id: 'kenney-lowpoly-3d',
            label: 'Kenney Low Poly 3D',
            packs: 1,
            assets: 1,
          },
        ],
        packs,
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/g/game/assets/scope?test', {
    waitUntil: 'domcontentloaded',
  });
  const cards = page.getByRole('region', { name: 'Artists' }).getByRole('button');
  await expect(cards).toHaveCount(5);
  const rowTops = () => cards.evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().top));
  const phone = await rowTops();
  expect(phone[1]).toBe(phone[0]);
  expect(phone[2]).toBeGreaterThan(phone[1]!);
  await expect
    .poll(() =>
      cards
        .first()
        .locator('img')
        .evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const kenney = page.getByRole('button', { name: /^Kenney, 1 pack/ });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const save = page.getByRole('button', { name: 'Save asset scope' });
  const saveScope = async () => {
    const write = page.waitForResponse(
      (response) => response.url().endsWith('/api/v1/games/game/assets/scope') && response.request().method() === 'PUT',
    );
    await save.click();
    expect((await write).ok()).toBe(true);
    await expect(save).toBeDisabled();
  };
  const reloadScope = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(kenney).toBeVisible({ timeout: 90_000 });
  };
  await kenney.click();
  await expect(kenney).toHaveAttribute('data-scope-state', 'included');
  await back.focus();
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.setViewportSize({ width: 844, height: 390 });
  expect(new Set(await rowTops()).size).toBe(1);
  await back.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Artists', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Styles', exact: true }).click();
  const lowPoly = page.getByRole('button', { name: /^Low-poly 3D, 1 pack/ });
  await lowPoly.click();
  await lowPoly.click();
  await expect(lowPoly).toHaveAttribute('data-scope-state', 'excluded');
  await saveScope();
  await reloadScope();
  await expect(kenney).toHaveAttribute('data-scope-state', 'included');
  await page.getByRole('button', { name: 'Styles', exact: true }).click();
  await expect(lowPoly).toHaveAttribute('data-scope-state', 'excluded');
  await lowPoly.click();
  await expect(lowPoly).not.toHaveAttribute('data-scope-state');
  await saveScope();
  await reloadScope();
  await page.getByRole('button', { name: 'Styles', exact: true }).click();
  await expect(lowPoly).toBeVisible();
  await expect(lowPoly).not.toHaveAttribute('data-scope-state');
  expect(saved.include.artists).toEqual(['kenney']);
  expect(saved.exclude.styles).toEqual([]);
  await page.getByRole('button', { name: 'Packs', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Search packs' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^kenney kit, 1 asset, in scope/ })).toBeVisible();
});
