import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { commandFixture } from '../src/features/commands-inbox/fixtures';
import { buildId } from './support/mock-game-api';

test.setTimeout(90_000);
test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  await page.route('**/api/v1/jobs?gameId=*', (route) => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/v1/me/commands', (route) => route.fulfill({ json: { commands: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
});

for (const count of [0, 1]) {
  test(`shows only ${count} real games in the grid`, async ({ page }, testInfo) => {
    await page.goto(`/all?test&games=${count}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.games-spotlight')).toHaveCount(count);
    if (count === 1) expect(await page.evaluate(() => window.scrollY)).toBe(0);
    if (count === 1) await page.getByRole('button', { name: 'Close game' }).click();
    await expect(page.getByRole('button', { name: 'New game' })).toBeVisible();
    await expect(page.locator('.game-tile')).toHaveCount(count);
    await expect(page.getByRole('button', { name: /^Mossy Leap:/ })).toHaveCount(0);
    await testInfo.attach(`${testInfo.project.name}-${count}-games`, {
      body: await capture(page),
      contentType: 'image/png',
    });
  });
}

test('places the games grid behind the floating controls', async ({ page }, testInfo) => {
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1180, height: 820 },
  );
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.games-spotlight')).toHaveCount(0);
  await expect
    .poll(async () => {
      const grid = await page.locator('.games-grid').boundingBox();
      const floor = await page.locator('.games-floor').boundingBox();
      return grid && floor ? grid.y - floor.y : null;
    })
    .toBe(0);
});

async function capture(page: import('@playwright/test').Page): Promise<Buffer> {
  const session = await page.context().newCDPSession(page);
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    return Buffer.from(data, 'base64');
  } finally {
    await session.detach();
  }
}

test('keeps keyboard navigation when the initial jobs request finishes late', async ({ page }) => {
  let releaseJobs!: () => void;
  const jobsReady = new Promise<void>((resolve) => {
    releaseJobs = resolve;
  });
  await page.route('**/api/v1/jobs?state=active', async (route) => {
    await jobsReady;
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
      jobs: unknown[];
    };
    await route.fulfill({ json: { jobs: fixture.jobs } });
  });
  await page.goto('/all?test');
  const tiles = page.locator('.game-tile');
  await expect(tiles).toHaveCount(3);
  await tiles.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tiles.nth(1)).toBeFocused();
  const response = page.waitForResponse('**/api/v1/jobs?state=active');
  releaseJobs();
  await response;
  await expect(tiles.getByText('Building 40%')).toHaveCount(0);
  await expect(page.locator('.games-spotlight')).toHaveCount(0);
  await expect(tiles.nth(1)).toBeFocused();
});

test('browses three real game tiles with the keyboard', async ({ page }) => {
  await page.goto('/all?test&spotlight=g_1');

  const tiles = page.locator('.game-tile');
  await expect(tiles).toHaveCount(3, { timeout: 30_000 });
  await expect(tiles.getByText('Building 40%')).toHaveCount(0);
  const cells = page.getByRole('gridcell');
  const nextId = await cells.nth(1).getAttribute('data-game-id');
  expect(nextId).toBeTruthy();

  await page.getByRole('button', { name: 'Close game' }).click();
  await expect(page.locator('.games-spotlight')).toHaveCount(0);
  await tiles.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tiles.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('spotlight')).toBe(nextId);

  await page.keyboard.press('Escape');
  await expect.poll(() => page.url()).not.toContain('spotlight');
  // Closing the select view remounts the screen; the library used to re-select
  // the first game once that navigation landed, so assert the dismissed grid.
  await page.waitForTimeout(200);
  expect(page.url()).not.toContain('spotlight');
  await expect(page.locator('.games-spotlight')).toHaveCount(0);
  await expect(tiles).toHaveCount(3);
});

test('opens a game at its position in the phone library', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all?test');
  const cells = page.locator('.games-grid [role="gridcell"]');
  await expect(cells).toHaveCount(3);
  const order = await cells.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-game-id')));
  await cells.first().locator('.game-tile').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(cells.nth(1)).toHaveClass(/is-selected/);
  expect(
    await cells.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-game-id'))),
  ).toEqual(order);
  const boxes = await Promise.all([cells.nth(0).boundingBox(), cells.nth(1).boundingBox()]);
  expect(boxes[0]!.y).toBeLessThan(boxes[1]!.y);
  // It rests fully on screen and never under the top controls' strip (its scroll margin).
  const margin = await cells.nth(1).evaluate((element) => Number.parseFloat(getComputedStyle(element).scrollMarginTop));
  expect(margin).toBeGreaterThan(0);
  await expect(cells.nth(1)).toBeInViewport({ ratio: 1 });
  expect((await cells.nth(1).boundingBox())!.y).toBeGreaterThanOrEqual(margin - 1);
  await expect(page.getByRole('button', { name: 'Close game' })).toBeFocused();
});

test('aligns the last game with the bottom of the phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all?test');
  const cells = page.locator('.games-grid [role="gridcell"]');
  await expect(cells).toHaveCount(3);
  await cells.first().locator('.game-tile').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(cells.last()).toHaveClass(/is-selected/);
  await expect
    .poll(
      async () => {
        const box = await cells.last().boundingBox();
        return box ? Math.abs(box.y + box.height - 844) : Infinity;
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(2);
});

test('keeps the last game aligned when its initial content grows', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const responseReady = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/games/*/commands', async (route) => {
    await responseReady;
    await route.fulfill({ json: { commands: [commandFixture({ options: [{ id: 'yes', label: 'Yes' }] })] } });
  });
  await page.goto('/all?test');
  const cells = page.locator('.games-grid [role="gridcell"]');
  await expect(cells).toHaveCount(3);
  await cells.first().locator('.game-tile').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(cells.last()).toHaveClass(/is-selected/);
  release();
  await expect(cells.last().getByText('Which gate should the courtyard use?')).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => {
        const box = await cells.last().boundingBox();
        return box ? Math.abs(box.y + box.height - 844) : Infinity;
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(4);
});

test('aligns a near-end game with the bottom when its top cannot reach the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all?test');
  await page.addStyleTag({
    content:
      '.games-floor, .games-screen { padding-bottom: 0 } .games-grid::before { content: ""; height: 900px } .games-grid > :last-child { height: 1px; overflow: hidden } .games-spotlight { height: 250px; overflow: hidden }',
  });
  const cells = page.locator('.games-grid [role="gridcell"]');
  await expect(cells).toHaveCount(3);
  await cells.first().locator('.game-tile').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(cells.nth(1)).toHaveClass(/is-selected/);
  await expect
    .poll(
      async () => {
        const box = await cells.nth(1).boundingBox();
        return box ? Math.abs(box.y + box.height - 844) : Infinity;
      },
      { timeout: 20_000 },
    )
    .toBeLessThan(4);
});

for (const method of ['Escape', 'Back'] as const) {
  test(`stops the opening scroll when the game is closed with ${method}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const original = window.scrollTo.bind(window);
      window.scrollTo = ((options: ScrollToOptions) => {
        const observed = window as unknown as { scrollRequests: string[] };
        observed.scrollRequests ??= [];
        observed.scrollRequests.push(options.behavior ?? 'auto');
        original(options);
      }) as typeof window.scrollTo;
    });
    await page.goto('/all?test');
    const cells = page.locator('.games-grid [role="gridcell"]');
    await expect(cells).toHaveCount(3);
    await cells.first().locator('.game-tile').focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(cells.last()).toHaveClass(/is-selected/);
    await expect
      .poll(
        () =>
          page.evaluate(() => (window as unknown as { scrollRequests?: string[] }).scrollRequests?.includes('smooth')),
        {
          timeout: 20_000,
        },
      )
      .toBe(true);
    if (method === 'Back') await page.goBack();
    else await page.keyboard.press('Escape');
    await expect(cells.last()).not.toHaveClass(/is-selected/);
    const requests = await page.evaluate(() => (window as unknown as { scrollRequests: string[] }).scrollRequests);
    expect(requests.at(-1), JSON.stringify(requests)).toBe('instant');
  });
}

test('keeps spotlight actions and close control touch sized on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout assertion');
  await page.goto('/all?test&spotlight=g_2');

  const play = page.getByRole('button', { name: 'Play', exact: true });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const create = page.getByRole('button', { name: 'New game' });
  const close = page.getByRole('button', { name: 'Close game' });
  await expect(play).toBeEnabled({ timeout: 30_000 });
  await expect(create).toHaveCount(0);

  // The spotlight's Play orb and Edit have matching touch targets (#2821).
  const playBox = (await play.boundingBox())!;
  expect(playBox.height).toBeGreaterThanOrEqual(50);
  expect(playBox.width).toBe(playBox.height);
  expect(await edit.boundingBox()).toMatchObject({ width: playBox.width, height: playBox.height });
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(40);

  await close.click();
  await expect(create).toBeVisible();

  const plus = create.locator('.plus');
  const icon = plus.locator('svg');
  await expect(icon).toHaveAttribute('viewBox', '0 0 16 16');
  // Core #2423: the round yellow + is the UI library's create orb, so it is drawn exactly as a bare one.
  const [buttonStyle, libraryStyle, plusStyle] = await Promise.all([
    create.evaluate(paint),
    page.evaluate(() => {
      const orb = document.createElement('button');
      orb.className = 'ogm-glass-orb ogm-tone-create ogm-size-fab';
      document.body.append(orb);
      const style = getComputedStyle(orb);
      const painted = {
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        borderColor: style.borderTopColor,
        boxShadow: style.boxShadow,
        color: style.color,
      };
      orb.remove();
      return painted;
    }),
    plus.evaluate((element) => {
      const style = getComputedStyle(element);
      return { backgroundColor: style.backgroundColor, color: style.color };
    }),
  ]);
  expect(buttonStyle).toEqual(libraryStyle);
  expect(buttonStyle.backgroundColor).toBe('rgb(255, 191, 50)');
  expect(buttonStyle.color).toBe('rgb(29, 27, 22)');
  expect(plusStyle).toEqual({ backgroundColor: 'rgba(0, 0, 0, 0)', color: buttonStyle.color });

  await expect(create.getByText('New game', { exact: true })).toHaveCount(0);
});

test('fits the spotlight actions at maximum text size with a landscape safe-area inset', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone landscape layout assertion');
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: fixture.games.map((game) => ({ ...game, canManageAccess: true })) } }),
  );
  await page.setViewportSize({ width: 780, height: 360 });
  await page.addInitScript(() => localStorage.setItem('ogm.settings', JSON.stringify({ textScale: 2 })));
  await page.goto('/all?test&spotlight=g_2');
  await page.addStyleTag({ content: '.games-screen { --safe-l: 47px; }' });

  const play = page.getByRole('button', { name: 'Play', exact: true });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  const settings = page.getByRole('button', { name: 'Goblin Cellar settings' });
  await expect(play).toBeEnabled();
  await expect(edit).toBeVisible();
  await expect(settings).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const playBox = (await play.boundingBox())!;
  expect(playBox.width).toBe(playBox.height);
  expect(await edit.boundingBox()).toMatchObject({ width: playBox.width, height: playBox.height, y: playBox.y });
  const { button, text } = await edit.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return { button: element.getBoundingClientRect().toJSON(), text: range.getBoundingClientRect().toJSON() };
  });
  expect(text.left).toBeGreaterThan(button.left + 1);
  expect(text.right).toBeLessThan(button.right - 1);

  const actionsBox = (await page.locator('.games-spotlight-actions').boundingBox())!;
  const settingsBox = (await settings.boundingBox())!;
  expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(actionsBox.x + actionsBox.width);
});

test('orders the library after playing two games', async ({ page }) => {
  const played = new Map<string, string>();
  let sequence = 0;
  const games = ['g_a', 'g_b'].map((id) => ({
    id,
    title: id,
    ownerId: 'user',
    repo: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: {
        games: games.map((game) => ({ ...game, lastPlayedAt: played.get(game.id) ?? null })),
      },
    }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    return route.fulfill({ json: games.find((game) => game.id === id) });
  });
  // A play is recorded once its play document can load (566a7d573), so each game needs a build snapshot.
  const doc = JSON.parse(readFileSync(new URL('./fixtures/bridge-game/design/design.json', import.meta.url), 'utf8'));
  await page.route(/\/api\/v1\/games\/g_[ab]\/branches\/main\/design$/, (route) =>
    route.fulfill({ json: { rev: 1, buildId, doc } }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]\/published$/, (route) =>
    route.fulfill({ status: 404, json: { error: 'not_found' } }),
  );
  await page.route(/\/api\/v1\/games\/g_[ab]\/play$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const lastPlayedAt = `2026-11-15T00:00:0${++sequence}.000Z`;
    played.set(id, lastPlayedAt);
    return route.fulfill({ json: { lastPlayedAt } });
  });
  for (const id of ['g_b', 'g_a']) {
    await page.goto(`/g/${id}?mode=play`);
    await expect.poll(() => played.has(id)).toBe(true);
  }
  await page.goto('/all?test');
  await expect
    .poll(() =>
      page
        .locator('[data-game-id]')
        .evaluateAll((nodes) => nodes.slice(0, 2).map((node) => node.getAttribute('data-game-id'))),
    )
    .toEqual(['g_a', 'g_b']);
});

test('keeps tile badges inside their card and clear of the controls and title', async ({ page }) => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
    jobs: Array<Record<string, unknown>>;
  };
  fixture.games.push({ ...fixture.games[2], id: 'g_empty', title: 'Empty game' });
  fixture.games.push({ ...fixture.games[2], id: 'g_featured', slug: 'mossy-leap', title: 'Mossy Leap' });
  fixture.jobs.push({ ...fixture.jobs[0], id: 'j_featured', gameId: 'g_featured' });
  await page.route('**/api/v1/jobs?state=active', (route) => route.fulfill({ json: { jobs: fixture.jobs } }));
  fixture.games[0]!.logoUrl = 'https://example.test/cover.png';
  fixture.games[2]!.choices = { genre: ['adventure', 'rpg'], vibe: ['cozy', 'creepy'] };
  await page.setViewportSize({ width: 667, height: 375 });
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: fixture.games } }));
  await page.goto('/all?test');
  await expect(page.locator('.game-new-badge').first()).toBeVisible();
  await expect(page.locator('.game-copy')).toHaveCount(0);
  await expect(page.locator('.game-logo')).toBeVisible();
  await expect(page.locator('[data-game-id="g_featured"] .game-building-chip')).toHaveCount(0);
  for (const size of [
    { width: 667, height: 375 },
    { width: 1440, height: 900 },
    { width: 1180, height: 820 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page.evaluate(() => window.scrollTo(0, 0));
    // The approved list (#1639) puts the status pill top left and the title, when there is no logo, centred.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const failures: string[] = [];
            const overlaps = (a: DOMRect, b: DOMRect) =>
              a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            const fixed = Array.from(document.querySelectorAll('.studio-logo, .studio-menu-button'))
              .map((element) => element.getBoundingClientRect())
              .filter((rect) => rect.width && rect.height);
            for (const control of document.querySelectorAll(
              '.game-tile .game-new-badge, .game-tile .game-building-chip',
            )) {
              const cell = control.closest('[role="gridcell"]')!;
              const box = control.getBoundingClientRect();
              const tile = cell.querySelector('.game-tile')!.getBoundingClientRect();
              const name = `${cell.getAttribute('data-game-id')} ${control.className}`;
              if (box.top < tile.top || box.bottom > tile.bottom || box.left < tile.left || box.right > tile.right)
                failures.push(`${name}: outside its card`);
              if (box.top < innerHeight && fixed.some((rect) => overlaps(rect, box)))
                failures.push(`${name}: covered by navigation`);
              for (const other of cell.querySelectorAll('.game-tile .game-new-badge, .game-tile .game-building-chip')) {
                if (other !== control && overlaps(other.getBoundingClientRect(), box))
                  failures.push(`${name}: overlaps another control`);
              }
              const title = cell.querySelector('.game-tile .game-tile-meta strong')?.getBoundingClientRect();
              if (title && overlaps(title, box)) failures.push(`${name}: overlaps the title`);
            }
            return failures;
          }),
        { message: JSON.stringify(size), timeout: 5000 },
      )
      .toEqual([]);
  }
});

test('opens the cog tools in place and keeps the game close', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the overlapping controls are a phone layout');
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: fixture.games.map((game) => ({ ...game, canManageAccess: true })) } }),
  );
  await page.route('**/api/v1/games/*/access', (route) => route.fulfill({ json: { users: [] } }));
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  const closeGame = page.getByRole('button', { name: 'Close game', includeHidden: true });
  await expect(closeGame).toBeVisible();
  await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(closeGame).toBeVisible();
  await closeGame.focus();
  await expect(closeGame).toBeFocused();
});

test('wraps landscape tags without replacing the game actions', async ({ page }) => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  const game = fixture.games.find(({ id }) => id === 'g_2')!;
  game.canManageAccess = true;
  game.tags = [
    'Solo',
    'Puzzle',
    'Versus',
    'Online',
    'Pixel art',
    'Turn based',
    'AnUninterruptedCreatorSuppliedTagThatMustRemainInsideTheGameDetailColumn',
  ];
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: fixture.games } }));
  await page.route('**/api/v1/games/*/access', (route) =>
    route.fulfill({
      json: { users: [{ email: 'kim@example.com', name: 'Kim', userId: 'u1', role: 'maker', access: 'edit' }] },
    }),
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all?test&spotlight=g_2');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await expect(play.locator('svg')).toBeVisible();
  await expect(edit.locator('svg')).toBeVisible();
  await expect(play.getByText('Play', { exact: true })).toHaveCount(0);
  await expect(edit.getByText('Edit', { exact: true })).toHaveCount(0);
  await expect(play).toHaveCSS('box-shadow', /0px 12px 30px -10px/);
  await expect(edit).toHaveCSS('box-shadow', /0px 10px 30px -10px/);

  await page.setViewportSize({ width: 844, height: 390 });
  const tags = page.getByRole('list', { name: 'Tags' });
  await expect
    .poll(() =>
      tags.evaluate((element) => ({
        multipleRows:
          new Set(Array.from(element.children, (tag) => Math.round(tag.getBoundingClientRect().top))).size > 1,
        overflow: element.scrollWidth - element.clientWidth,
      })),
    )
    .toEqual({ multipleRows: true, overflow: 0 });
  await expect(play.locator('svg')).toBeVisible();
  await expect(edit.locator('svg')).toBeVisible();

  await page.getByRole('button', { name: 'Goblin Cellar settings' }).click();
  await page
    .locator('.mf-tool')
    .getByRole('button', { name: /^Access/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Access', exact: true })).toBeVisible();
  await expect(page.getByText('Owner', { exact: true })).toBeVisible();
  await page.locator('.mf-tool').getByRole('button', { name: 'Back' }).click();
  await play.click();
  await expect(page).toHaveURL(/\/g\/g_2\?(?:v=main&)?mode=play$/);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`keeps Access clear of the logo at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
      games: Array<Record<string, unknown>>;
    };
    await page.route('**/api/v1/games', (route) =>
      route.fulfill({ json: { games: fixture.games.map((game) => ({ ...game, canManageAccess: true })) } }),
    );
    await page.route('**/api/v1/games/*/access', (route) => route.fulfill({ json: { users: [] } }));
    await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
    await page
      .locator('.mf-tool, .mf')
      .getByRole('button', { name: /Access/ })
      .first()
      .click();
    const logo = (await page.locator('.studio-logo').boundingBox())!;
    const heading = (await page.getByRole('heading', { name: 'Access', exact: true }).boundingBox())!;
    expect(heading.y).toBeGreaterThanOrEqual(logo.y + logo.height);
    await expect(page.locator('.mf-tool').getByRole('button', { name: 'Back' })).toBeVisible();
  });
}

function paint(element: Element) {
  const style = getComputedStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    backgroundImage: style.backgroundImage,
    borderColor: style.borderTopColor,
    boxShadow: style.boxShadow,
    color: style.color,
  };
}
