import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { taskCommandId } from './support/task-fixtures';

test.use({ serviceWorkers: 'block' });
test.setTimeout(120_000);

const sizes = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
  { width: 1024, height: 768 },
];

const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
  games: Array<{ id: string }>;
};

/** Holds the trailer response so the detail stays in its loading state until `release` runs. */
async function openWhileLoading(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands*', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/me/core-commands*', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: { notifications: [] } }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: fixture.games.map((game) =>
          game.id === 'g_1' ? { ...game, trailerUrl: '/fixture-trailer.mp4' } : game,
        ),
      },
    }),
  );
  await page.route('**/fixture-trailer.mp4', async (route) => {
    await held;
    await route.fulfill({
      contentType: 'video/mp4',
      body: readFileSync(new URL('./fixtures/tiny.mp4', import.meta.url)),
    });
  });
  return release;
}

test('uses the full action row beside the cog for players of a published game', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout assertion');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'player' } }),
  );
  const game = {
    ...fixture.games.find(({ id }) => id === 'g_2')!,
    ownerId: 'other-owner',
    creatorName: 'Dungeon Maker',
    canPlay: true,
    canEdit: false,
    tags: ['Dungeon'],
    stats: { version: '2.0.0', plays: 42 },
  };
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [game] } }));
  await page.goto('/all?test&spotlight=g_2');

  const detail = page.getByRole('region', { name: 'Goblin Cellar spotlight' });
  await expect(detail.getByText('Dungeon Maker')).toBeVisible();
  await expect(detail.getByText('v2.0.0')).toBeVisible();
  await expect(detail.getByText('42 plays')).toBeVisible();
  await expect(detail.getByText('Build a dungeon full of goblins.')).toBeVisible();
  await expect(detail.getByRole('list', { name: 'Tags' })).toContainText('Dungeon');
  await expect(detail.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);

  const play = detail.getByRole('button', { name: 'Play', exact: true });
  const settings = detail.getByRole('button', { name: 'Goblin Cellar settings' });
  await expect(play).toBeEnabled();
  await expect(settings).toBeVisible();
  const row = (await detail.locator('.games-spotlight-actions').boundingBox())!;
  const playBox = (await play.boundingBox())!;
  const settingsBox = (await settings.boundingBox())!;
  expect(playBox.width).toBeGreaterThan(settingsBox.width * 2);
  expect(playBox.x).toBe(row.x);
  expect(settingsBox.x + settingsBox.width).toBeCloseTo(row.x + row.width, 1);
  // Kevin 12-17: the board's card is slate with an aqua ring (GamesOpenPlayer.dc.html:147, --k:#6fd6b4), whatever the
  // game's leading tag; a Dungeon-led card used to turn maroon with a red ring.
  await expect(page.locator('.games-spotlight')).toHaveCSS('box-shadow', /^rgb\(111, 214, 180\) 0px 0px 0px 2px/);
});

for (const size of sizes) {
  test(`nothing covers the detail controls while loading at ${size.width}x${size.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const release = await openWhileLoading(page);
    await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('region', { name: 'Midnight Crumbs spotlight' }).getByText('Building 40%')).toHaveCount(
      0,
    );
    // Scroll each control into view before checking its centre and inset edges.
    const covered = async () => {
      const controls = page.locator(
        '.games-play, .games-edit, .games-close, .studio-library-volume button, .studio-menu-button:not([hidden])',
      );
      const failures: string[] = [];
      for (let index = 0; index < (await controls.count()); index++) {
        const control = controls.nth(index);
        if (!(await control.isVisible())) continue;
        await control.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
        failures.push(
          ...(await control.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const inset = Math.min(box.width, box.height) / 4;
            const points = [
              [box.x + box.width / 2, box.y + box.height / 2],
              [box.x + inset, box.y + box.height / 2],
              [box.right - inset, box.y + box.height / 2],
              [box.x + box.width / 2, box.y + inset],
              [box.x + box.width / 2, box.bottom - inset],
            ];
            return points.flatMap(([x, y]) => {
              const top = document.elementFromPoint(x!, y!);
              return top && element.contains(top)
                ? []
                : [`${element.getAttribute('aria-label')} covered by ${top?.tagName}.${top?.className}`];
            });
          })),
        );
      }
      return failures;
    };
    expect(await covered()).toEqual([]);
    release();
    await expect
      .poll(() => page.locator('.game-trailer-layer video').evaluate((video: HTMLVideoElement) => video.readyState), {
        timeout: 15_000,
      })
      .toBeGreaterThan(1);
    expect(await covered()).toEqual([]);
  });
}

for (const size of sizes) {
  test(`round icon buttons centre their glyph and the top controls share one size at ${size.width}x${size.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.mouse.move(0, 0);
    await page.setViewportSize(size);
    const release = await openWhileLoading(page);
    release();
    await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Close game' })).toBeVisible({ timeout: 90_000 });
    const buttons = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '.games-close, .studio-library-volume .menu-circle, .studio-menu-button:not([hidden])',
        ),
      ].map((button) => {
        const box = button.getBoundingClientRect();
        const glyph = button.querySelector('.icon, svg:not(.ring)')!;
        const inner = glyph.getBoundingClientRect();
        return {
          name: button.getAttribute('aria-label'),
          width: Math.round(box.width),
          height: Math.round(box.height),
          dx: Math.round(inner.x + inner.width / 2 - (box.x + box.width / 2)),
          dy: Math.round(inner.y + inner.height / 2 - (box.y + box.height / 2)),
        };
      }),
    );
    expect(buttons.length, JSON.stringify(size)).toBeGreaterThanOrEqual(1);
    // The opened game's X sits on its cover at the approved design's size (#1639); the top controls match each other.
    const top = buttons.filter((button) => button.name !== 'Close game');
    for (const button of buttons) {
      if (button.name !== 'Close game')
        expect({ name: button.name, size, width: button.width, height: button.height }).toMatchObject({
          width: top[0]!.width,
          height: top[0]!.height,
        });
      expect(Math.abs(button.dx), JSON.stringify(button)).toBeLessThanOrEqual(1);
      expect(Math.abs(button.dy), JSON.stringify(button)).toBeLessThanOrEqual(1);
    }
  });
}

for (const size of [
  { width: 844, height: 390 },
  { width: 1180, height: 820 },
  { width: 1024, height: 768 },
  { width: 1366, height: 1024 },
]) {
  test(`RestoreBound detail fits its landscape column at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const release = await openWhileLoading(page);
    release();
    const restorebound = {
      ...fixture.games[0],
      id: 'g_restorebound',
      slug: 'restorebound',
      title: 'RestoreBound',
      stats: { version: '1.0.0', plays: 1200 },
    };
    await page.route('**/api/v1/games', (route) =>
      route.fulfill({ json: { games: [...fixture.games, restorebound] } }),
    );
    await page.goto('/all?test&spotlight=g_restorebound', { waitUntil: 'domcontentloaded' });
    const detail = page.getByRole('region', { name: 'RestoreBound spotlight' });
    await expect(detail).toBeVisible({ timeout: 90_000 });
    const geometry = await detail.evaluate((element) => {
      const copy = element.querySelector('.games-spotlight-copy')!.getBoundingClientRect();
      const heading = element.querySelector('h1')!.getBoundingClientRect();
      const close = element.querySelector('.games-close')!.getBoundingClientRect();
      const stats = [...element.querySelectorAll('.games-detail-meta')].map((item) => item.getBoundingClientRect());
      // A one-word title must never split mid-word; it shrinks to its column instead.
      const titleRange = document.createRange();
      titleRange.selectNodeContents(element.querySelector('h1')!);
      return {
        titleLines: new Set([...titleRange.getClientRects()].map((rect) => Math.round(rect.top))).size,
        titleOverlapsClose:
          heading.left < close.right &&
          heading.right > close.left &&
          heading.top < close.bottom &&
          heading.bottom > close.top,
        clippedStats: stats.some((item) => item.left < copy.left - 1 || item.right > copy.right + 1),
      };
    });
    expect(geometry).toEqual({ titleLines: 1, titleOverlapsClose: false, clippedStats: false });
    for (const name of ['Play', 'Edit']) {
      const button = page.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 0.99 });
      expect(
        await button.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        }),
      ).toBe(true);
    }
  });
}

const wordy = {
  title: 'Goblin Cellar and the Endless Lantern Festival of the North',
  tagline: 'Dig out the cellar, hang up the lanterns and hold the door against every goblin in the north. '.repeat(3),
  tags: ['Solo', 'Dungeon', 'Roguelike', 'Pixel art', 'Turn-based', 'Story'],
};

/** The game's open reviews as `GET /games/:id/commands` answers them. */
const openReviews = (count: number) =>
  ['Torch style', 'Door colour', 'Goblin hats'].slice(0, count).map((title, index) => ({
    command_id: taskCommandId(index + 1),
    decision_id: taskCommandId(index + 1),
    job_id: null,
    ticket: String(201 + index),
    title,
    summary: title,
    version: 1,
    question: `${title}?`,
    blocking: false,
    recommend: 'a',
    opened_at: '2026-12-22T08:00:00.000Z',
    options: ['a', 'b'].map((id) => ({
      id,
      label: id,
      media: { url: 'https://example.test/cover.png', kind: 'image', width: 320, height: 180 },
    })),
  }));

/** Opens an owned game whose reviews wait until the returned function runs. */
async function openBeforeReviews(page: Page, game: object, reviews: number) {
  (await openWhileLoading(page))();
  const owned = {
    ...fixture.games.find(({ id }) => id === 'g_2')!,
    creatorName: 'Kim',
    canPlay: true,
    canManageAccess: true,
    tags: ['Solo', 'Dungeon', 'Roguelike'],
    stats: { version: '143.2.0', plays: 42 },
    ...game,
  };
  let arrive!: () => void;
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [owned] } }));
  await page.route('**/api/v1/games/*/commands', async (route) => {
    await held;
    await route.fulfill({ json: { commands: openReviews(reviews) } });
  });
  await page.goto('/all?test&spotlight=g_2', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.games-settings')).toBeVisible({ timeout: 90_000 });
  await page.evaluate(() => document.fonts.ready);
  return arrive;
}

const actionBoxes = (page: Page) =>
  page.locator('.games-play, .games-edit, .games-settings').evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return { name: button.getAttribute('aria-label'), x, y, width, height };
    }),
  );

for (const size of [
  { width: 844, height: 390 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]) {
  for (const [name, game, reviews] of [
    ['no reviews', {}, 0],
    ['one review and no cover', { coverUrl: null }, 1],
    ['three reviews and long texts', wordy, 3],
    ['three reviews, long texts and no cover', { ...wordy, coverUrl: null }, 3],
  ] as const) {
    test(`late reviews leave Play, Edit and Settings in place at ${size.width}x${size.height}: ${name}`, async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'each case sets its own viewport');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize(size);
      const arrive = await openBeforeReviews(page, game, reviews);
      const before = await actionBoxes(page);
      expect(before).toHaveLength(3);
      const answered = page.waitForResponse('**/api/v1/games/*/commands');
      arrive();
      await answered;
      const rows = page.locator('.commands-inbox-entry');
      await expect(rows).toHaveCount(reviews);
      expect(await actionBoxes(page)).toEqual(before);
      for (const button of await page.locator('.games-play, .games-edit, .games-settings').all())
        await expect(button).toBeInViewport({ ratio: 0.99 });
      // The description shows whole lines: all of it, or two and an ellipsis.
      const lines = await page.locator('.games-tagline').evaluate((element) => {
        const line = Number.parseFloat(getComputedStyle(element).lineHeight);
        return { shown: element.clientHeight / line, needed: element.scrollHeight / line };
      });
      expect(lines.shown).toBeCloseTo(Math.min(2, Math.round(lines.needed)), 1);
      if (reviews === 0) return;
      // The first review shows under the buttons, and scrolling reaches the last one.
      await expect(rows.first()).toBeInViewport();
      await page.locator('.games-title-row').hover();
      await page.mouse.wheel(0, 2_000);
      await expect(rows.last()).toBeInViewport({ ratio: 0.99 });
    });
  }
}
