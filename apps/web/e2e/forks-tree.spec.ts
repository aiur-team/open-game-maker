import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { artifactShot } from './support/artifact-shot';

test.use({ serviceWorkers: 'block' });

const fork = {
  id: 'g_night',
  title: 'Night Mode',
  creatorName: 'Sam',
  published: true,
  canPlay: true,
  publiclyVisible: true,
  baseReleaseId: 'r8',
  baseVersion: '8',
  versionsAhead: 2,
  features: [
    { text: 'After-dark arena', version: '2', description: 'A darker arena with glowing hazards and softer lighting.' },
    { text: 'Night soundtrack', version: '2', description: 'A new soundtrack plays during night matches.' },
    { text: 'Lantern pickups', version: '2', description: 'Players can collect lanterns to light nearby blocks.' },
  ],
  status: 'offered',
  mergedIntoReleaseId: null,
};
const data = {
  gameTitle: 'Blobs VS Blocks',
  publicLiveReleaseId: 'r10',
  forkedFrom: null,
  forkReleaseId: 'r10',
  canOffer: false,
  canManageForks: true,
  history: [
    { id: 'r10', version: '10', live: true, summary: 'Boss rush' },
    { id: 'r9', version: '9', live: false, summary: 'Night arena' },
    { id: 'r8', version: '8', live: false, summary: 'Combo meter' },
    { id: 'r7', version: '7', live: false, summary: 'Chain counter sound' },
    { id: 'r6', version: '6', live: false, summary: 'Two-player mode' },
    { id: 'r5', version: '5', live: false, summary: 'New blob faces' },
    { id: 'r4', version: '4', live: false, summary: 'Online rooms' },
  ],
  forks: [
    fork,
    {
      ...fork,
      id: 'g_chain',
      title: 'Chain sounds',
      creatorName: 'Ava',
      baseReleaseId: 'r6',
      baseVersion: '6',
      status: 'merged',
      mergedIntoReleaseId: 'r7',
    },
    {
      ...fork,
      id: 'g_zen',
      title: 'Zen',
      creatorName: 'Kim',
      baseReleaseId: 'r4',
      baseVersion: '4',
      versionsAhead: 1,
      status: 'open',
      mergedIntoReleaseId: null,
    },
  ],
  offers: [
    {
      id: 'offer1',
      title: 'Night Mode changes',
      from: { id: fork.id, title: fork.title },
      creatorName: 'Sam',
      estimateSummary: 'Add an after-dark arena, night soundtrack and lantern pickups',
      features: fork.features,
    },
  ],
};
const normal = {
  sizeClass: 'small',
  rangeUnits: [2, 4],
  confidence: 'low',
  fits: true,
  allowance: { rangePercent: [2, 4], remainingPercent: 40, overBalance: false },
};
type State =
  | 'tree'
  | 'detail'
  | 'detail-open'
  | 'over-budget'
  | 'unavailable'
  | 'player'
  | 'empty'
  | 'merging'
  | 'refused'
  | 'checking';

// The board's Fredoka and Nunito, served from the repo's offline copies so captures match the board render.
const fonts = new URL('../design-parity/fonts/', import.meta.url);
async function localFonts(page: Page) {
  await page.route('https://fonts.googleapis.com/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()!;
    return file.endsWith('.ttf')
      ? route.fulfill({ contentType: 'font/ttf', body: readFileSync(new URL(file, fonts)) })
      : route.fulfill({
          contentType: 'text/css',
          body: readFileSync(new URL('fonts.css', fonts), 'utf8').replaceAll(
            "url('./",
            "url('https://fonts.googleapis.com/local/",
          ),
        });
  });
}

const COPY_CHECKS: Partial<Record<State, object>> = {
  refused: { state: 'ready', refusal: 'rights', files: ['assets/lantern.png', 'assets/music/night.ogg'] },
  checking: { state: 'checking' },
};

async function openForks(page: Page, state: State) {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost' ? route.fallback() : route.abort();
  });
  await localFonts(page);
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  const player = state === 'player';
  if (player)
    await page.route('**/api/v1/me', (route) =>
      route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
    );
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: fixture.games.map((game) => ({
          ...game,
          ownerId: player ? 'other' : 'u1',
          canEdit: !player,
          canPlay: true,
          canManageAccess: !player,
          canManageRelease: !player,
        })),
      },
    }),
  );
  await page.route('**/api/v1/games/*/access', (route) => route.fulfill({ json: { users: [] } }));
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/games/*/forks', (route) =>
    route.fulfill({
      headers: {
        'x-ogm-user-id': 'u1',
        'x-ogm-capability': player ? 'player' : 'creator',
        'x-ogm-platform-role': 'none',
      },
      json: {
        ...data,
        canManageForks: !player,
        forks:
          state === 'empty'
            ? []
            : data.forks.map((item) => (item.id === fork.id && player ? { ...item, status: 'open' } : item)),
        offers: state === 'empty' || player ? [] : data.offers,
      },
    }),
  );
  await page.route('**/api/v1/games/*/fork-check', (route) =>
    route.fulfill({ json: COPY_CHECKS[state] ?? { state: 'ready', refusal: null } }),
  );
  await page.route('**/api/v1/budget/estimate', (route) =>
    state === 'unavailable'
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.fulfill({
          json:
            state === 'over-budget'
              ? {
                  ...normal,
                  fits: false,
                  allowance: { rangePercent: [12, 12], remainingPercent: 8, overBalance: true },
                }
              : normal,
        }),
  );
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
  await page.getByRole('button', { name: /^Forks/ }).click();
  await expect(page.getByRole('dialog', { name: 'Forks' })).toBeVisible();
  if (!['tree', 'empty', 'refused', 'checking'].includes(state))
    await page.getByRole('button', { name: /Night Mode/ }).click();
  if (state === 'detail-open') await page.getByText('After-dark arena').click();
}

const captures: Array<{ state: State; width: number; height: number }> = [
  { state: 'tree', width: 390, height: 844 },
  { state: 'detail', width: 390, height: 844 },
  { state: 'over-budget', width: 390, height: 844 },
  { state: 'unavailable', width: 390, height: 844 },
  { state: 'player', width: 390, height: 844 },
  { state: 'empty', width: 390, height: 844 },
  { state: 'merging', width: 390, height: 844 },
  { state: 'refused', width: 390, height: 844 },
  { state: 'refused', width: 1280, height: 800 },
  { state: 'checking', width: 390, height: 844 },
  { state: 'detail', width: 1280, height: 800 },
  { state: 'detail-open', width: 390, height: 844 },
  { state: 'tree', width: 1280, height: 800 },
  { state: 'detail-open', width: 1280, height: 800 },
  { state: 'empty', width: 1280, height: 800 },
  { state: 'tree', width: 844, height: 390 },
  { state: 'detail', width: 820, height: 1180 },
  { state: 'detail', width: 1180, height: 820 },
];

for (const { state, width, height } of captures) {
  test(`${state} at ${width}x${height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'captures explicit viewports');
    await page.setViewportSize({ width, height });
    let finishTake: (() => void) | undefined;
    if (state === 'merging') {
      const pending = new Promise<void>((resolve) => {
        finishTake = resolve;
      });
      await page.route('**/api/v1/games/*/offers/*/take', async (route) => {
        await pending;
        await route.fulfill({ status: 500 });
      });
    }
    await openForks(page, state);
    if (state === 'tree') {
      const merged = page.locator('[data-fork-id="g_chain"]');
      await expect(merged).toHaveAttribute('data-base-release-id', 'r6');
      await expect(merged).toHaveAttribute('data-merged-release-id', 'r7');
      await expect(merged.locator('path')).toHaveCount(2);
      await expect(page.getByRole('button', { name: /Zen/ })).toBeVisible();
    }
    if (state === 'empty') await expect(page.getByText('No forks yet')).toBeVisible();
    if (state === 'refused') {
      await expect(page.getByText('This game uses assets that can’t be copied')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Fork this game' })).toHaveCount(0);
    }
    if (state === 'checking') await expect(page.getByRole('button', { name: 'Fork this game' })).toBeDisabled();
    if (state === 'detail-open') await expect(page.getByText('A darker arena with glowing hazards')).toBeVisible();
    if (state === 'player') await expect(page.getByRole('button', { name: 'Merge into main' })).toHaveCount(0);
    if (state === 'over-budget')
      await expect(page.getByRole('img', { name: /8% of your daily build allowance left/ })).toBeVisible();
    if (state === 'unavailable') await expect(page.getByText('Estimate unavailable')).toBeVisible();
    if (state === 'detail' || state === 'merging') {
      await expect(page.getByRole('button', { name: 'Review offer' })).toBeEnabled();
      const staging = page.getByRole('region', { name: 'Staging step' });
      await expect(staging).toContainText('Unavailable');
      await expect(staging).toContainText('Private staging isn’t available yet');
      await expect(page.getByRole('button', { name: 'Merge into main' })).toBeDisabled();
    }
    if (state === 'merging') {
      await page.getByRole('button', { name: 'Review offer' }).click();
      await expect(page.getByText('Preparing Night Mode')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Preparing review…' })).toBeDisabled();
    }
    const screenshot = testInfo.outputPath(`${state}-${width}x${height}.png`);
    await page.evaluate(() => document.fonts.ready);
    await artifactShot(page, { path: screenshot, scale: 'css', animations: 'disabled' });
    if (existsSync(screenshot))
      await testInfo.attach(`${state} ${width}x${height}`, { path: screenshot, contentType: 'image/png' });
    finishTake?.();
  });
}
