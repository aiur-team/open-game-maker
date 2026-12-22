import { readFileSync } from 'node:fs';
import sharp from 'sharp';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { installNewRoutes } from './fixtures/new-routes';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

for (const { name, path, header } of [
  { name: 'New Game Look', path: '/new?test&step=family', header: '.new-game-head' },
  { name: 'Fonts', path: '/new?test&step=fonts', header: '.ngf .top' },
  { name: 'external game', path: '/all/game/g1/source', header: '.external-game .top' },
]) {
  test(`${name} keeps the title and Back above the studio blur`, async ({ page }) => {
    await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
    await installAuthRoutes(page, { signedIn: true, github: 'kim' });
    await installNewRoutes(page);
    await page.route('**/api/v1/jobs?*', (route) => authenticatedJson(route, { jobs: [] }));
    await page.route('**/api/v1/games/g1/external-source', (route) =>
      authenticatedJson(route, {
        imported: true,
        title: 'Imported game',
        fork: 'owner/game',
        upstream: 'upstream/game',
        importedRevision: '1'.repeat(40),
        verified: true,
      }),
    );
    await page.route('**/api/v1/games/g1/upstream-update', (route) =>
      authenticatedJson(route, {
        status: 'available',
        currentRevision: '1'.repeat(40),
        upstreamRevision: '2'.repeat(40),
      }),
    );
    if (name === 'New Game Look') {
      const families = JSON.parse(readFileSync(new URL('./fixtures/style-families.json', import.meta.url), 'utf8'));
      const additional = Array.from({ length: 8 }, (_, index) => {
        const family = structuredClone(families[1]);
        family.id = `fixture-${index}`;
        family.label = `Look ${index}`;
        family.sets[0].id = `fixture-set-${index}`;
        return family;
      });
      await page.route('**/api/catalog/style-families', (route) =>
        route.fulfill({ json: [...families, ...additional] }),
      );
    }
    if (name === 'Fonts') {
      await page.route('**/api/catalog/assets?kind=font&*', (route) =>
        route.fulfill({
          json: {
            assets: Array.from({ length: 120 }, (_, index) => ({
              id: `font-${index}`,
              title: `Font ${index}`,
              pack: { id: 'fixture', title: 'Fonts' },
              rights: { uses: ['in-game'] },
              font: { family: `Font ${index}`, style: 'Regular', weight: 400, categories: ['display'] },
              previews: { source: `/api/catalog/assets/font-${index}/media/source` },
            })),
            nextCursor: null,
          },
        }),
      );
      await page.route('**/api/catalog/assets/*/media/source', (route) => route.fulfill({ status: 404 }));
    }

    for (const { fontsScroll, ...viewport } of [
      { width: 390, height: 844, fontsScroll: '.ngf-body' },
      { width: 1440, height: 900, fontsScroll: '.ngf .fonts' }, // Wide screens scroll only the rows.
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(path);
      const nav = page.locator(header);
      const title = nav.getByRole('heading', { level: 1 });
      const back = nav.getByRole('button', { name: 'Back', exact: true });
      await expect(title).toBeVisible();
      await expect(back).toBeVisible();
      if (name === 'external game') {
        await scrollExternalContent(page);
      } else {
        const scroll = page.locator(name === 'Fonts' ? fontsScroll : '.new-game-body');
        await expect.poll(() => scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
        await scroll.evaluate((el) => (el.scrollTop = 200));
        await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      }
      for (const safeTop of ['0px', '44px']) {
        await page.evaluate((value) => document.documentElement.style.setProperty('--safe-t', value), safeTop);
        if (name === 'external game') {
          await expectExternalHeaderSafe(page, title, back, Number.parseInt(safeTop, 10));
        } else {
          await expectAboveStudioEdge(page, title);
          await expectAboveStudioEdge(page, back);
        }
      }
    }

    if (name === 'New Game Look') await expectGamesSpotlightEdge(page);
  });
}

async function scrollExternalContent(page: Page) {
  await expect(page.getByText('Update Available', { exact: true })).toBeVisible();
  // The bare board scrolls its content under its own header. Force overflow even on a tall desktop.
  const content = page.locator('.external-game .ex-content');
  await content.evaluate((el) => ((el as HTMLElement).style.paddingBottom = '500px'));
  await expect.poll(() => content.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await content.evaluate((el) => (el.scrollTop = 180));
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
}

async function expectExternalHeaderSafe(page: Page, title: Locator, back: Locator, safeTop: number) {
  for (const control of [title, back]) {
    await expect(control).toBeVisible();
    await expect
      .poll(() =>
        control.evaluate((el, inset) => {
          const rect = el.getBoundingClientRect();
          return rect.top >= inset && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
        }, safeTop),
      )
      .toBe(true);
  }
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  // The board has no studio logo or scroll overlay; on a phone they covered the header (#3274).
  await expect(page.locator('.studio-logo')).toBeHidden();
  await expect(page.locator('.studio-scroll-edge')).toBeHidden();
}

test('Talk keeps its pinned headings clear on opening, scrolling and returning', async ({ page }, testInfo) => {
  testInfo.setTimeout(360_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true, github: 'kim' });
  const routes = await installNewRoutes(page);
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ json: { source: 'off' } }));
  const conversation = await installTalkHeaderConversation(page);
  await page.goto('/new?test&step=genre', { waitUntil: 'domcontentloaded' });
  const adventure = page.getByRole('button', { name: 'Adventure', exact: true });
  await expect(adventure).toBeVisible();
  await adventure.dispatchEvent('click');
  await expect(adventure).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__ogmHost?.navigate('/new?test&step=family'));
  // With SmallScaleInt under Isometric, Pixel Town is the only Pixel art set in this fixture.
  for (const name of ['Pixel art', 'Select Pixel Town']) {
    const option = page.getByRole('button', { name, exact: true });
    await expect(option).toBeVisible();
    await option.dispatchEvent('click');
  }
  await expect(page.getByRole('button', { name: 'Pixel art', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.__ogmHost?.navigate('/new?test&step=logo'));
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Background', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  const nav = page.locator('.new-game-screen > header');
  const title = nav.getByRole('heading', { name: 'Talk it through' });
  const back = nav.getByRole('button', { name: 'Back', exact: true });
  const log = page.getByRole('region', { name: 'Scope conversation' }).getByRole('log');
  const picks = page.getByRole('group', { name: 'Your picks' });
  const checkHeader = async (state: string) => {
    await expect(title).toBeInViewport();
    await expect(nav).toHaveClass(/ogm-pinned-nav/);
    await expect(page.locator('.executor-chat-bar')).toHaveCount(0);
    const headings = await nav.getByRole('heading').all();
    for (const heading of headings) await expectAboveStudioEdge(page, heading);
    await expectAboveStudioEdge(page, back);
    // Talk's board owns its header and keeps the studio-wide edge out of its stacking context.
    await expect(page.locator('.studio-scroll-edge')).toHaveCSS('display', 'none');
    await expectSharpTitle(page, title);
    const path = testInfo.outputPath(`talk-${state}.png`);
    await page.screenshot({ path, animations: 'disabled' });
    await testInfo.attach(state, { path, contentType: 'image/png' });
  };
  await expect(log.getByText(conversation.opening)).toBeVisible();
  await expect(picks.getByText('Pixel art', { exact: true })).toBeVisible();
  expect(routes.scopeRequests).toHaveLength(1);
  expect(routes.scopeRequests.at(-1)).toMatchObject({ choices: { family: 'pixel-town' } });
  await checkHeader('opening');
  conversation.replay();
  await expect(log.getByText(conversation.last)).toBeVisible();
  const headerY = (await nav.boundingBox())!.y;
  await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(150);
  await expect(log).toHaveCSS('mask-image', /linear-gradient/);
  await log.evaluate((el) => (el.scrollTop = 0));
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0);
  await expect
    .poll(() =>
      log.evaluate((el) => {
        const first = el.firstElementChild!.getBoundingClientRect();
        return first.top - el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).paddingTop);
      }),
    )
    .toBeGreaterThanOrEqual(-1);
  await log.evaluate((el) => (el.scrollTop = Math.max(150, el.scrollHeight - el.clientHeight - 120)));
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  expect((await nav.boundingBox())!.y).toBeCloseTo(headerY, 0);
  const latest = log.getByRole('button', { name: 'Scroll to latest message' });
  await expect(latest).toBeVisible();
  await expect(latest).toHaveCSS('background-color', /^rgb\(/);
  await checkHeader('scrolled');
  await expect(log.locator('.talk-message')).toHaveText(conversation.text);
  await back.click();
  await expect(page.getByRole('heading', { name: 'Logo', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Background', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(log.locator('.talk-message')).toHaveText(conversation.text);
  await expect(picks.getByText('Pixel art', { exact: true })).toBeVisible();
  expect(routes.scopeRequests).toHaveLength(1);
  expect(conversation.abandons()).toBe(0);
  // Show the returned conversation's most recent context in the review still.
  await log.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(log.getByText(conversation.last)).toBeInViewport();
  await checkHeader('returned');
  await expectTalkHeadingAlignment(page, title);
});

async function expectTalkHeadingAlignment(page: Page, title: Locator) {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    const box = (await title.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-l', '48px');
    document.documentElement.style.setProperty('--safe-r', '16px');
  });
  const box = (await title.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 422)).toBeLessThanOrEqual(1);
}

async function installTalkHeaderConversation(page: Page) {
  const text = [
    'You picked a pixel art adventure. What will players explore or accomplish in the first few minutes?',
    'Two friends run a tiny bakery in a forest village and fight off goblins at night.',
    'I like the contrast between baking in daylight and defending the village at night. Should the fights be real-time or turn-based?',
    'Real-time. Players can swing a wooden spoon or throw a stale bread roll.',
    'That fits the cozy tone. Do both friends play at the same time?',
    'Yes, local co-op on one screen. One can deal with goblins while the other guards the bakery.',
    'When the goblins reach the bakery, what should happen to the players?',
    'They steal flour from the pantry. If the pantry empties, you have to start that night again.',
    'So surviving the night protects the ingredients. What do players do with those ingredients in daylight?',
    'Gather berries, mill flour, make bread and sell it to the villagers. Spend the earnings on recipes.',
    'For the first playable version, we can keep the village small and give each recipe one clear ingredient goal.',
    'Good. Let players unlock cinnamon rolls after their first successful night.',
    'We have the core loop: bake during the day, protect the pantry at night, then unlock a new recipe. Shall goblins get stronger each night?',
    'Yes, but give players a short break between waves to repair the bakery door.',
    'That sounds like a good first plan. We can build one village, two recipes, and three waves of goblins.',
  ];
  let turns = text.slice(0, 1);
  let abandons = 0;
  await page.route('**/api/v1/game-drafts/*/abandon', (route) => {
    abandons += 1;
    return route.fallback();
  });
  await page.route('**/api/v1/jobs/*/chat?*', (route) => {
    const since = Number(new URL(route.request().url()).searchParams.get('since') ?? 0);
    const messages = turns.map((message, index) => ({
      id: `m_talk_${index}`,
      job_id: 'draft:s_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
      at: new Date(Date.UTC(2026, 11, 1, 9, index)).toISOString(),
      actor: index % 2 ? 'creator' : 'agent',
      kind: 'text',
      text: message,
    }));
    const body = messages
      .map((message, index) => `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`)
      .slice(since)
      .join('');
    return route.fulfill({ contentType: 'text/event-stream', body: body || ': connected\n\n' });
  });
  return {
    opening: text[0]!,
    last: text.at(-1)!,
    text,
    replay: () => (turns = text),
    abandons: () => abandons,
  };
}

async function expectSharpTitle(page: Page, title: Locator) {
  // A backdrop-filter can paint over glyphs in WebKit even when the DOM stacking
  // checks look right. Compare the opaque text pixels with the edge layers off.
  const color = await title.evaluate((element) => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = getComputedStyle(element).color;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  });
  const clip = (await title.boundingBox())!;
  const actual = await page.screenshot({ clip, animations: 'disabled', scale: 'css' });
  const clear = await page.screenshot({
    clip,
    animations: 'disabled',
    scale: 'css',
    style: '.studio-scroll-edge, .new-game-screen > header::before { display: none !important; }',
  });
  const countTextPixels = async (shot: Buffer) => {
    const pixels = await sharp(shot).removeAlpha().raw().toBuffer();
    let count = 0;
    for (let offset = 0; offset < pixels.length; offset += 3) {
      if (color.every((value, channel) => Math.abs(value - pixels[offset + channel]!) <= 12)) count++;
    }
    return count;
  };
  const reference = await countTextPixels(clear);
  expect(reference, 'The unblurred title contains solid text pixels').toBeGreaterThan(100);
  expect(await countTextPixels(actual), 'Header blur must not soften the title glyphs').toBeGreaterThanOrEqual(
    reference * 0.95,
  );
}

test('keeps a scrolled title clear after navigation without ResizeObserver', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'ResizeObserver', { value: undefined }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: { games: Array.from({ length: 8 }, (_, index) => ({ ...fixture.games[index % 3], id: `g_${index + 1}` })) },
    }),
  );
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.game-tile')).toHaveCount(8);
  await page.locator('.game-tile').first().click();
  const title = page.locator('.games-spotlight h1');
  await expect(title).toBeVisible();
  await title.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 25));
  await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(80);
  await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().bottom)).toBeGreaterThan(0);
  await expectAboveStudioEdge(page, title);
  // Without ResizeObserver the edge still measures: once the title has scrolled past, the blur returns.
  await title.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom + 10));
  await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(0);
  await expect(page.locator('.studio-scroll-edge')).toBeVisible();
});

test('the games list has no dark band at rest and blurs only once scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({
      json: { games: Array.from({ length: 8 }, (_, index) => ({ ...fixture.games[index % 3], id: `g_${index + 1}` })) },
    }),
  );
  await page.goto('/all');
  await expect(page.locator('.game-tile')).toHaveCount(8);
  const edge = page.locator('.studio-scroll-edge');
  await expect(edge).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 120));
  await expect(edge).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(edge).toBeHidden();
});

async function expectGamesSpotlightEdge(page: Page) {
  await mockGamesRoutes(page);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  };
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: fixture.games.map((game) => ({ ...game, canManageAccess: true })) } }),
  );
  await page.route('**/api/v1/games/*/access', (route) =>
    route.fulfill({
      json: {
        users: Array.from({ length: 40 }, (_, index) => ({
          userId: `u${index + 10}`,
          name: `User ${index}`,
          email: `user${index}@example.test`,
          role: 'maker',
          access: 'play',
        })),
      },
    }),
  );
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/all?test&spotlight=g_1');
    const title = page.locator('.games-spotlight h1');
    const edge = page.locator('.studio-scroll-edge');
    await expect(title).toBeVisible();
    // Kevin 12-17: "find all pages with the blacked out nav bug and fix". Nothing has scrolled, so no edge.
    await expect(edge).toBeHidden();
    if (viewport.width === 390) {
      await page.evaluate(() => {
        const button = document.createElement('button');
        button.setAttribute('aria-label', 'Background music');
        button.style.cssText = 'position: fixed; top: 20px; left: 120px; width: 40px; height: 40px';
        document.querySelector('.games-screen')!.append(button);
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      // A control that is not a heading or Back never clears the edge.
      await expect(edge).not.toHaveAttribute('data-heading-overlap');
      await page.getByRole('button', { name: 'Background music' }).evaluate((el) => el.remove());
      await title.evaluate((el) => ((el as HTMLElement).style.visibility = 'hidden'));
      await title.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 25));
      await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(80);
      await expect.poll(() => title.evaluate((el) => el.getBoundingClientRect().bottom)).toBeGreaterThan(0);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await title.evaluate((el) => ((el as HTMLElement).style.visibility = 'visible'));
      await expectAboveStudioEdge(page, title);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(edge).toBeHidden();
    }
    await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
    await page
      .locator('.mf-tool')
      .getByRole('button', { name: /^Access/ })
      .click();
    const back = page.locator('.mf-tool-head').getByRole('button', { name: 'Back', exact: true });
    await expect(back).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(edge).toHaveAttribute('data-at-rest');
    await back.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 30));
    if (viewport.width === 390) {
      await expect.poll(() => back.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(80);
      await expect.poll(() => back.evaluate((el) => el.getBoundingClientRect().bottom)).toBeGreaterThan(0);
    }
    await expectAboveStudioEdge(page, back);
    if (viewport.width === 1440) {
      await expect(page.getByText('User 39', { exact: true })).toHaveCount(1);
      const copy = page.locator('.games-spotlight-copy');
      await copy.evaluate((el) => {
        el.scrollTop += el.querySelector('h1')!.getBoundingClientRect().top - 25;
      });
      await expect
        .poll(async () => {
          const [titleBox, copyBox] = await Promise.all([title.boundingBox(), copy.boundingBox()]);
          return titleBox!.y + titleBox!.height - copyBox!.y;
        })
        .toBeLessThan(0);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(edge).toBeVisible();
    }
  }
}

async function expectAboveStudioEdge(page: Page, target: Locator) {
  await expect
    .poll(
      () =>
        target.evaluate((element) => {
          for (let node: Element | null = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.filter.includes('blur(')) return `${node.tagName}: ${style.filter}`;
          }
          return null;
        }),
      { message: 'Pinned text and its ancestors must not have a blur filter' },
    )
    .toBeNull();
  const covered = () =>
    target.evaluate((element) => {
      const edge = document.querySelector<HTMLElement>('.studio-scroll-edge');
      if (!edge || getComputedStyle(edge).display === 'none' || getComputedStyle(edge).visibility === 'hidden')
        return false;
      const rect = element.getBoundingClientRect();
      const edgeRect = edge.getBoundingClientRect();
      const left = Math.max(rect.left, edgeRect.left);
      const top = Math.max(rect.top, edgeRect.top);
      const right = Math.min(rect.right, edgeRect.right);
      const bottom = Math.min(rect.bottom, edgeRect.bottom);
      if (left >= right || top >= bottom) return false;

      const target = element as HTMLElement;
      const previous = [edge.style.pointerEvents, target.style.pointerEvents];
      edge.style.pointerEvents = 'auto';
      target.style.pointerEvents = 'auto';
      const stack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
      edge.style.pointerEvents = previous[0]!;
      target.style.pointerEvents = previous[1]!;
      const edgeIndex = stack.indexOf(edge);
      const targetIndex = stack.indexOf(element);
      return edgeIndex !== -1 && (targetIndex === -1 || edgeIndex < targetIndex);
    });
  await expect.poll(covered, { message: 'Studio scroll blur must not cover the title or Back control' }).toBe(false);
  await expect(page.locator('.studio-scroll-edge')).toHaveCSS('pointer-events', 'none');
}
