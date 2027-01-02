import { expect, test, type Frame, type Page, type Route, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi } from './support/mock-game-api';

// #1281: a review card plays the reviewed slice in place. Kevin taps the card on his phone and is in the moment under
// review (here, wave 3) in under 5 s, with the host menu available. The slice is the build named on the
// round, started in its scenario on the app's own origin.
const gameId = 'g_fall-1281-8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e90';
const keptBuild = 'preview-8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e90';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

test('the review checker shows its Play control inside the viewport', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, []);
  await page.goto(`/g/${gameId}/review-play-test?build=b_wave`);

  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await expect(play).toBeInViewport({ ratio: 1 });
  await expect(play).toHaveText('');
});

test('a review card plays its slice inline, straight into the scenario', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the slice is judged on the 390x844 phone');
  testInfo.setTimeout(120_000);
  const designs: string[] = [];
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, designs);
  await installFrameAssetApi(page);
  await page.goto('/fall/review');

  const card = page.getByRole('region', { name: 'Review for task publish' });
  const picture = card.getByRole('button', { name: /Open .*: Playable build/ });
  await expect(picture).toBeVisible();
  /* Nothing loads from the games host until the tap. */
  await expect(page.locator('iframe')).toHaveCount(0);
  await capture(page, testInfo, 'review-slice-card');

  /* One tap: the card opens in the running game. */
  const tapped = Date.now();
  await picture.tap();
  const viewer = page.getByRole('dialog', { name: 'Playable build' });
  const slice = viewer.frameLocator('iframe.review-slice');
  const game = await gameFrame(page);
  await expect
    .poll(() => game.evaluate(() => window.__fixture.messages.includes('design.apply')), { timeout: 20_000 })
    .toBe(true);
  const elapsed = Date.now() - tapped;
  expect(elapsed, 'tap to a running slice').toBeLessThan(5_000);
  expect(await game.evaluate(() => window.__fixture.params)).toMatchObject({ scenario: 'endless/wave-3' });
  await slice.getByRole('button', { name: 'Menu' }).click();
  const pause = slice.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
  await pause.getByRole('button', { name: 'Report a bug' }).click();
  const report = slice.getByRole('dialog', { name: 'Report a bug' });
  const description = report.getByRole('textbox', { name: 'Describe the issue' });
  const typeInstead = report.getByRole('button', { name: 'Type instead' });
  await expect(description.or(typeInstead)).toBeVisible();
  if (await typeInstead.isVisible()) await typeInstead.click();
  await expect(description).toBeEditable();
  /* The reviewed build, not the branch head. */
  expect(designs).toContain(`/api/v1/games/${gameId}/builds/b_wave/design`);
  await page.waitForTimeout(1_000);
  await capture(page, testInfo, 'review-slice-playing');
  await report.getByRole('button', { name: 'Cancel' }).click();
  await expect(pause.getByRole('button', { name: 'Resume' })).toBeVisible();
  await testInfo.attach('tap-to-slice-ms', { body: String(elapsed), contentType: 'text/plain' });
});

test('the picture grows into the game, waits for a slow one, and goes back to its card', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the slice is judged on the 390x844 phone');
  testInfo.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, [], [{ kind: 'still', url: '/brand/gm.webp' }]);
  await installFrameAssetApi(page);
  let release = () => undefined as void;
  const slow = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/frame-bootstrap/${gameId}/b_wave/**`, async (route) => {
    await slow;
    await route.fallback();
  });
  await page.goto('/fall/review');
  const picture = page.getByRole('button', { name: /Open .*: Playable build/ });
  const card = (await picture.boundingBox())!;
  const box = () => page.locator('.review-play-picture').boundingBox();
  /* Every frame of the way, from the box of the card's picture to the whole stage: no cut. */
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { __widths: number[] }).__widths = seen;
    const look = () => {
      const layer = document.querySelector('.review-play-picture');
      if (layer) seen.push(layer.getBoundingClientRect().width);
      requestAnimationFrame(look);
    };
    look();
  });
  await picture.tap();
  const stage = (await page.locator('.review-play-stage').boundingBox())!;
  await expect.poll(async () => (await box())?.width).toBeCloseTo(stage.width, 0);
  const widths = await page.evaluate(() => (window as unknown as { __widths: number[] }).__widths);
  expect(widths[0]).toBeLessThan(card.width + (stage.width - card.width) / 2);
  await expect(page.getByRole('status', { name: 'Loading game' })).toBeVisible();
  await expect(page.locator('.review-play-picture')).toHaveCSS('opacity', '1');
  await capture(page, testInfo, 'review-slice-waits');

  release();
  await expect(page.locator('.review-play-picture')).toHaveCSS('opacity', '0', { timeout: 30_000 });
  await capture(page, testInfo, 'review-slice-game');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.review-play-stage')).toHaveCount(0);
  expect((await picture.boundingBox())!.y).toBeCloseTo(card.y, 0);
  await expect(picture).toBeFocused();
});

test('a maker plays the kept build of a live round and finds the unsent note again (#5213)', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the slice is judged on the 390x844 phone');
  const designs: string[] = [];
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page, designs, [{ kind: 'still', url: '/brand/gm.webp' }], {
    ...{ id: 'round-live', ticket: '1281', track: 'game', playUrl: null, decisionIds: ['wave-length'] },
    questions: [{ question: 'How long is a wave?', recommendation: 'One minute' }],
    sliceUrl: `https://app.example.test/g/${gameId}/review-play-test?build=${keptBuild}&preview=1281&scenario=endless%2Fwave-3`,
  });
  await installFrameAssetApi(page);
  await page.goto('/fall/review');
  await expect(page.getByText('How long is a wave? Recommended: One minute')).toBeVisible();
  await expect(page.getByText('wave-length')).toHaveCount(0);
  const note = page.getByLabel('Review note');
  await note.fill('The third wave comes too soon');
  await capture(page, info, 'live-round-card');
  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  const game = await gameFrame(page, keptBuild);
  await expect.poll(() => game.evaluate(() => window.__fixture.messages.includes('design.apply'))).toBe(true);
  expect(await game.evaluate(() => window.__fixture.params)).toMatchObject({ scenario: 'endless/wave-3' });
  expect(designs).toContain(`/api/v1/games/${gameId}/previews/1281/design`);
  await capture(page, info, 'live-round-playing');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(note).toHaveValue('The third wave comes too soon');
  await capture(page, info, 'live-round-back');
});

declare global {
  interface Window {
    __fixture: { params: Record<string, string>; messages: string[] };
  }
}

async function gameFrame(page: Page, build = 'b_wave'): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      () => {
        found = page.frames().find((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/${build}/`));
        return found === undefined ? false : found.evaluate(() => window.__fixture !== undefined).catch(() => false);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}

async function installApi(page: Page, designs: string[], media: object[] = [], round: object = {}) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/notifications/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    }
    if (path === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === `/api/v1/games/${gameId}`) {
      return json(route, { id: gameId, title: 'Block Fall', ownerId: 'u1', canEdit: true });
    }
    if (path === '/api/v1/games/resolve/fall') {
      return json(route, {
        game: {
          id: gameId,
          ownerId: 'u1',
          title: 'Block Fall',
          slug: 'fall',
          repo: null,
          createdAt: '2026-11-07T17:00:00.000Z',
        },
      });
    }
    if (path === `/api/v1/games/${gameId}/review-rounds`) {
      return json(route, {
        rounds: [
          {
            id: 'round-wave-3',
            ticket: 'publish',
            track: 'prototype-publish',
            category: 'gameplay',
            question: 'Is wave 3 fair?',
            works: ['Endless waves'],
            limitations: [],
            decisionIds: [],
            sourceTickets: ['1281'],
            clipStatus: null,
            playUrl: `https://app.example.test/g/${gameId}?mode=edit&build=b_wave&scenario=endless%2Fwave-3`,
            sliceUrl: `https://app.example.test/g/${gameId}/play?build=b_wave&scenario=endless%2Fwave-3`,
            media,
            postedAt: '2026-11-23T00:00:00.000Z',
            ...round,
          },
        ],
      });
    }
    if (path.endsWith('/design')) {
      designs.push(path);
      return json(route, {
        rev: 1,
        buildId: path.includes('/branches/') ? 'b_main' : 'b_wave',
        doc: { schemaVersion: 1, globals: {}, entities: {} },
      });
    }
    if (path === `/api/v1/games/${gameId}/commands`) return json(route, { commands: [] });
    if (path === `/api/v1/games/${gameId}/previews`) return json(route, { previews: [] });
    if (path === `/api/v1/games/${gameId}/review-drafts`) return json(route, { drafts: [] });
    if (path === '/api/v1/jobs' || path === '/api/v1/jobs/active') return json(route, { jobs: [] });
    return json(route, { error: 'not_mocked', path }, 404);
  });
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
