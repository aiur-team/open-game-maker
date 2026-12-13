import { expect, test, type Frame, type Page } from '@playwright/test';

import { emptyScene } from '@ogm/design-log';

import { installAuthRoutes } from './fixtures/auth-routes';
import { buildId, installGameApi } from './support/mock-game-api';
import { bridgeOrigin } from './support/visibility';

type Box = { x: number; y: number; width: number; height: number };
type Fixture = { send(t: string, payload: unknown): void; hd2d: { doc: Doc; weather?: string }[] };
type Doc = { lighting: { shafts?: { intensity: number; count?: number; when?: { weather?: string[] } } } };

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

/** Dusk Helm's forest look: short shafts that come and go, only in clear or partly cloudy weather (#1149). */
const forest = {
  version: 1,
  lighting: {
    ambient: { color: '#ffc982', intensity: 0.85 },
    grade: { temperature: 0.6, saturation: 1.1, contrast: 1.08 },
    shafts: {
      direction: 1.1,
      color: '#ffb04a',
      intensity: 0.65,
      count: 5,
      reach: 0.45,
      width: 0.05,
      pool: 1,
      cycle: 8,
      chance: 0.8,
      when: { biomes: ['forest'], weather: ['clear', 'partly-cloudy'] },
    },
    clouds: { coverage: 0.45, scale: 0.55, speed: 0.015, direction: 0.3, shadow: 0.5, sun: 0.4 },
    dapple: { mask: 'canopy', scale: 0.3, speed: 0.08, intensity: 0.2 },
    lights: [
      {
        id: 'campfire',
        x: 0,
        y: 0,
        radius: 260,
        color: '#ff9a3c',
        intensity: 0.7,
        flicker: { amount: 0.3, rate: 7, seed: 3 },
      },
    ],
  },
  focus: { mode: 'depthBands', target: 'player', smoothing: 0.15, strength: 0.6, range: 0.25, hero: 'hero' },
  atmosphere: {},
  particles: {
    emitters: [
      { preset: 'forest-leaves', at: [0, 4, 0] },
      { preset: 'soft-motes', at: [0, 2, 0] },
    ],
    wind: { direction: [1, -0.25, 0.3], strength: 1.2, seed: 3 },
  },
};

// Kevin tunes lighting himself in the editor (2026-11-22): every change has to reach the running game, live.
test('Visuals and detailed lighting edit the running scene through the game frame', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  test.slow(); // Context setup alone took 33 seconds on CI before this test's bridge round trips.
  await page.setViewportSize({ width: 390, height: 844 });
  const game = await openEditor(page);
  const visuals = visualsButton(page);
  await expect(visuals).toHaveCount(0);
  await game.evaluate((doc) => fixture().send('hd2d.scene', { doc, biome: 'forest', weather: 'clear' }), forest);

  await visuals.click();
  const panel = page.getByRole('region', { name: 'Visuals' });
  await panel.getByRole('slider', { name: 'God rays' }).fill('0.3');
  await expect.poll(() => lastApply(game)).toMatchObject({ doc: { lighting: { shafts: { intensity: 0.3 } } } });

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await menu.getByRole('button', { name: 'More', exact: true }).click();
  await menu.getByRole('button', { name: 'Detailed lighting', exact: true }).click();
  const details = page.getByRole('dialog', { name: 'Detailed lighting' });
  await expect(details.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.3');
  await details.getByRole('slider', { name: 'Beams' }).fill('2');
  await expect
    .poll(() => lastApply(game))
    .toMatchObject({ doc: { lighting: { shafts: { intensity: 0.3, count: 2 } } } });

  await details.getByRole('button', { name: 'Weather', exact: true }).click();
  await details.getByRole('group', { name: 'Preview' }).getByRole('button', { name: 'Rain' }).click();
  await expect.poll(() => lastApply(game)).toMatchObject({ weather: 'rain' });
  await details.getByRole('group', { name: 'Shafts in' }).getByRole('button', { name: 'Rain' }).click();
  await expect
    .poll(async () => (await lastApply(game))?.doc.lighting.shafts?.when?.weather)
    .toEqual(['clear', 'partly-cloudy', 'rain']);
  /* The game's echo of each edit never pulls the controls back. */
  await details.getByRole('button', { name: 'Sun shafts', exact: true }).click();
  await expect(details.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.3');
});

// The map maker covers the game while a scene document is open (#1209): lighting edits there would be unseen.
test('Visuals closes the map maker before showing lighting controls', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  await page.setViewportSize({ width: 844, height: 390 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const game = await openEditor(page, '&scene=goblin-cave', async () => {
    await page.route(`${bridgeOrigin}/d/**/manifest.json`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), editorPanels: [{ id: 'arena', controls: [] }] },
      });
    });
    await page.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
      route.fulfill({ json: { rev: 4, buildId, doc: { schemaVersion: 1, globals: {}, entities: {} } } }),
    );
    await page.route('**/api/v1/games/game/editor/scenes/goblin-cave', async (route) => {
      await held;
      await route.fulfill({
        json: { rev: 1, doc: emptyScene('game', 'goblin-cave', 'smallscaleint'), author: 'agent', sprites: {} },
      });
    });
  });
  await game.evaluate((doc) => fixture().send('hd2d.scene', { doc, biome: 'forest', weather: 'clear' }), forest);
  const visuals = visualsButton(page);
  await expect(visuals).toBeVisible();

  release();
  const map = page.locator('canvas[aria-label="Map"]');
  const panel = page.getByRole('region', { name: 'Visuals' });
  await expect(map).toBeVisible();
  await expect(panel).toHaveCount(0);
  await visuals.click();
  await expect(map).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(page.getByRole('button', { name: 'Arena', exact: true })).toBeVisible();
  const bounds = await panel.boundingBox();
  expect(bounds).not.toBeNull();
  expect(intersects(bounds!, await box(page, '.dev-panel-picks'))).toBe(false);
  expect(intersects(await box(page, '.ogm-glass-tool-rail'), await box(page, '.dev-panel-picks'))).toBe(false);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
]) {
  test(`Visuals and edit controls stay reachable at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
    await page.setViewportSize(viewport);
    const game = await openEditor(page);
    await game.evaluate((doc) => fixture().send('hd2d.scene', { doc, biome: 'forest', weather: 'clear' }), forest);
    const visuals = visualsButton(page);
    await visuals.click();
    const panel = page.getByRole('region', { name: 'Visuals' });
    await expect(panel).toBeVisible();
    await page
      .locator('.edit-workspace-chat aiur-composer')
      .getByRole('button', { name: 'Chat', exact: true })
      .click({ trial: true });
    await panel.getByRole('slider', { name: 'God rays' }).click({ trial: true });
    await page
      .getByRole('toolbar', { name: 'Tools' })
      .getByRole('button', { name: 'Select', exact: true })
      .click({ trial: true });
    await testInfo.attach(`visuals-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await menu.getByRole('button', { name: 'Play', exact: true }).click({ trial: true });
    await menu.getByRole('button', { name: 'Close menu', exact: true }).click();
    await visuals.click();
    await expect(panel).toHaveCount(0);
    await page.getByRole('button', { name: 'Play', exact: true }).click({ trial: true });
  });
}

/* Runs in the game frame. */
declare function fixture(): Fixture;

/** `routes` go in after the defaults, so they answer first. */
async function openEditor(page: Page, query = '', routes?: () => Promise<void>): Promise<Frame> {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' } }),
  );
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ status: 403, json: {} }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/games/game/branches', (route) => route.fulfill({ json: { branches: [] } }));
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await routes?.();
  await page.goto(`/g/game?mode=edit&test${query}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.edit-workspace')).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost?.game?.bridgeState,
        ),
      { timeout: 30_000 },
    )
    .toBe('ready');
  const game = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/d/`))!;
  await game.evaluate(() => {
    Object.assign(window, { fixture: () => (window as unknown as { __fixture: Fixture }).__fixture });
  });
  return game;
}

function lastApply(game: Frame) {
  return game.evaluate(() => fixture().hd2d.at(-1));
}

function visualsButton(page: Page) {
  return page.getByRole('navigation', { name: 'Editor panels' }).getByRole('button', { name: 'Visuals', exact: true });
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  expect(found, `${selector} is laid out`).not.toBeNull();
  return found!;
}

function intersects(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
