import { expect, test, type Frame, type Page, type Route, type TestInfo } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi } from './support/mock-game-api';

// #1281: a review card plays the reviewed slice in place. Kevin taps the card on his phone and is in the moment under
// review (here, wave 3) in under 5 s, with the host menu available. The slice is the build named on the
// round, started in its scenario on the app's own origin.
const gameId = 'g_fall-1281-8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e90';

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

  const card = page.getByRole('region', { name: 'Review for ticket publish' });
  await card.getByRole('button', { name: /Open .*: Playable build/ }).click();
  const viewer = page.getByRole('dialog', { name: 'Playable build' });
  await viewer.getByRole('button', { name: 'Play' }).click();
  const slice = viewer.frameLocator('iframe.review-slice');
  const play = slice.getByRole('button', { name: 'Play' });
  await expect(play).toBeEnabled({ timeout: 20_000 });
  await expect(viewer.locator('iframe.review-slice')).toHaveAttribute(
    'src',
    `/g/${gameId}/play?build=b_wave&scenario=endless%2Fwave-3`,
  );
  /* Nothing loads from the games host until the tap. */
  expect(page.frames().some((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/b_wave/`))).toBe(false);
  await capture(page, testInfo, 'review-slice-card');

  const tapped = Date.now();
  await play.tap();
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

declare global {
  interface Window {
    __fixture: { params: Record<string, string>; messages: string[] };
  }
}

async function gameFrame(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      () => {
        found = page.frames().find((frame) => frame.url().includes(`/frame-bootstrap/${gameId}/b_wave/`));
        return found === undefined ? false : found.evaluate(() => window.__fixture !== undefined).catch(() => false);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}

async function installApi(page: Page, designs: string[]) {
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
            media: [],
            postedAt: '2026-11-23T00:00:00.000Z',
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
