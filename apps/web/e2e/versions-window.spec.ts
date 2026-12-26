import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { mockGamesRoutes } from './fixtures/games-routes';
import { artifactShot } from './support/artifact-shot';

// #3956: on the games list Versions is a window over the screen, the editor menu's own (Versions*.dc.html).
test.use({ reducedMotion: 'reduce' });

const games = (
  JSON.parse(readFileSync(new URL('./fixtures/games.json', import.meta.url), 'utf8')) as {
    games: Array<Record<string, unknown>>;
  }
).games;
const release = (id: string, version: string, seq: number) => ({
  id,
  version,
  seq,
  buildId: `build_${seq}`,
  gameId: 'g_1',
  snapshotId: `snapshot_${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: '2026-12-14T12:00:00Z',
  changelog: { summary: 'Added a room', items: [{ kind: 'add', text: 'Added a room' }] },
});

async function openVersions(page: Page, who: 'maker' | 'player') {
  await page.addInitScript(() => {
    const pad = { index: 0, id: 'pad', axes: [0, 0], buttons: [] as { pressed: boolean; value: number }[] };
    for (let index = 0; index < 17; index += 1) pad.buttons.push({ pressed: false, value: 0 });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    Object.assign(window, { testPad: pad });
  });
  await installAuthRoutes(page, { signedIn: true });
  await mockGamesRoutes(page);
  const json = (path: string, body: object) =>
    page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json: body }));
  const maker = who === 'maker';
  await json('jobs?gameId=*', { jobs: [] });
  await json('me/commands', { commands: [] });
  await json('budget/status', { unitLabel: 'coins' });
  await json('games', {
    games: games.map((game) => ({ ...game, canManageAccess: maker, canEdit: maker, canPlay: true })),
  });
  await json('games/*/access', { users: [] });
  await json('games/g_1', {
    ...games[0],
    canEdit: maker,
    canManageRelease: maker,
    visibility: 'listed',
    releaseState: 'released',
    repoVisibility: 'private',
  });
  await json('games/g_1/previews', {
    previews: [
      {
        ticket: '12',
        buildId: 'preview-00000000-0000-4000-8000-000000000001',
        createdAt: '2026-12-16T12:00:00Z',
        title: 'Boss arena',
      },
    ],
  });
  await json('games/g_1/releases', { releases: [release('r1', '1.0.0', 1), release('r2', '2.0.0', 2)] });
  await json('games/g_1/branches', {
    branches: [{ id: 'main', name: 'main', status: 'active', version: '2.0.1', latestBuildId: 'build_2' }],
  });
  await json('games/g_1/builds', {
    builds: [{ id: 'build_2', branchId: 'main', status: 'tested', artifact: 'present' }],
  });
  await json('games/g_1/rollback-preview?*', { affectedSaves: 0 });
  await json('games/g_1/publish-preview?*', { version: '3.0.0', changelog: { summary: 'New', items: [] } });
  await page.goto('/all?test&spotlight=g_1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Midnight Crumbs settings' }).click();
  const tile = page.locator('.mf-tool').getByRole('button', { name: /^Versions/ });
  await tile.scrollIntoViewIfNeeded();
  return tile;
}

async function pressControllerBack(page: Page) {
  const set = (pressed: boolean) =>
    page.evaluate(async (down) => {
      const pad = (window as unknown as { testPad: { buttons: { pressed: boolean; value: number }[] } }).testPad;
      // Which face button is Back follows the pad's maker; Select is Back on every pad.
      pad.buttons[8] = { pressed: down, value: Number(down) };
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, pressed);
  await set(true);
  await set(false);
}

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'phone-sideways', width: 844, height: 390 },
  { name: 'desktop', width: 1280, height: 800 },
]) {
  for (const who of ['maker', 'player'] as const) {
    test(`opens Versions as a window for the ${who} on ${viewport.name}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the test sets its own sizes');
      await page.setViewportSize(viewport);
      const tile = await openVersions(page, who);
      const window_ = page.getByRole('dialog', { name: 'Versions' });
      const back = window_.getByRole('button', { name: 'Back', exact: true });
      const scroll = () =>
        page.evaluate(() => [window.scrollY, document.querySelector('.games-spotlight-copy')!.scrollTop]);
      const closed = async () => {
        await expect(window_).toHaveCount(0);
        await expect(tile).toBeFocused();
        await expect(page.locator('#root')).not.toHaveAttribute('inert');
      };
      const before = await scroll();

      await tile.click();
      await expect(back).toBeFocused();
      const panel = (await window_.locator('.mf-panel').boundingBox())!;
      expect(panel.width).toBeCloseTo(Math.min(viewport.height <= 500 ? 560 : 380, viewport.width - 20), 0);
      expect(panel.height).toBeCloseTo(Math.min(492, viewport.height - 20), 0);
      expect(panel.x + panel.width / 2).toBeCloseTo(viewport.width / 2, 0);
      expect(panel.y + panel.height / 2).toBeCloseTo(viewport.height / 2, 0);
      await artifactShot(page, { path: testInfo.outputPath(`versions-${who}-${viewport.name}.png`), scale: 'css' });

      // The page behind neither scrolls nor takes a tap or a key.
      await page.mouse.move(5, 5);
      await page.mouse.wheel(0, 600);
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
      await page.mouse.wheel(0, 600);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(await scroll()).toEqual(before);
      for (const key of ['ArrowDown', 'ArrowRight', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'End']) {
        await page.keyboard.press(key);
        expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.mf-versions-shade')))).toBe(true);
      }
      expect(page.url()).toContain('spotlight=g_1');

      await back.click();
      await closed();
      await tile.click();
      await page.keyboard.press('Escape');
      await closed();
      await tile.click();
      await expect(back).toBeFocused();
      await pressControllerBack(page);
      await closed();
      // A tap beside the window closes it and reaches nothing behind.
      await tile.click();
      await page.mouse.click(5, viewport.height - 5);
      await closed();
      expect(page.url()).toContain('spotlight=g_1');

      await tile.click();
      if (who === 'player') {
        await expect(window_.getByRole('link', { description: /Boss arena/ })).toBeVisible();
        return;
      }
      for (const [row, action, question] of [
        ['Main', /^Publish/, /^Publish/],
        ['Main', /^New version/, /New version/],
        ['v1.0.0', /^Roll back/, /^Restore 1\.0\.0\?/],
      ] as const) {
        const fold = window_.getByRole('button', { name: new RegExp(`^${row.replaceAll('.', '\\.')}`) });
        if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
        await window_.getByRole('button', { name: action }).click();
        const asked = page.getByRole('dialog', { name: question });
        await expect(asked).toBeVisible();
        expect(
          await asked.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }),
        ).toBe(true);
        await page.keyboard.press('Escape');
        await expect(asked).toHaveCount(0);
        await expect(window_).toBeVisible();
      }
    });
  }
}

// #4246: WebKit may draw the window without its blur, so there its fill alone must hide the card behind.
test('the window hides the page behind where WebKit draws no blur', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one engine is enough');
  await (await openVersions(page, 'maker')).click();
  const fill = await page.locator('.mf-versions-shade .mf-panel').evaluate((panel) => {
    /* Chromium has no -webkit-backdrop-filter, so give the panel WebKit's rules by hand, and no blur. */
    const webkit = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((rule): rule is CSSSupportsRule => rule instanceof CSSSupportsRule)
      .filter((rule) => rule.conditionText.includes('-webkit-backdrop-filter'))
      .flatMap((rule) => [...rule.cssRules] as CSSStyleRule[]);
    for (const rule of webkit) if (panel.matches(rule.selectorText)) panel.style.cssText += rule.style.cssText;
    panel.style.setProperty('backdrop-filter', 'none');
    return getComputedStyle(panel).backgroundColor;
  });
  /* An opaque colour has no alpha: rgb(…) or color(srgb r g b). */
  expect(fill).toMatch(/^(rgb|color)\([^/,]+(,[^,]+){0,2}\)$/u);
});
