import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';

import { installAuthRoutes } from './fixtures/auth-routes';
import { openReadyGame } from './support/ready-game';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';
import { installMenuData } from './support/game-menu-data';
import { bridgeState } from './support/visibility';

test.use({ serviceWorkers: 'block' });

/*
 * The two rows that share a line, and the last row (Kevin, 2026-12-22, #3827). A game's own pages have no game running
 * behind them, and there the button opens the menu of the page.
 */
for (const [mode, path, half, last] of [
  ['loading', '/g/game?test', 'Join', 'Sign out'],
  ['play', '/g/game?test', 'Join', 'Invite'],
  ['edit', '/g/game?mode=edit&test', 'Share this moment', 'Sign out'],
  ['resources', '/g/game/resources?test', undefined, 'Sign out'],
] as const) {
  test(`More opens downward and shows every row in ${mode}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each viewport itself');
    test.setTimeout(120_000);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await installFrameAssetApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    if (mode === 'loading') await page.route('**/api/v1/artifacts/bytes/**', () => {});
    await page.goto(path);
    if (mode === 'play') await expect.poll(() => bridgeState(page), { timeout: 60_000 }).toBe('ready');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const panel = page.locator('.mf-panel:visible');
    const hidden = () =>
      panel.locator('.mf-body').evaluate((body) => Math.max(0, body.scrollHeight - body.clientHeight));
    /* Only a panel at rest has its real place: the last of its opening moves it by less than a pixel. */
    const atRest = () =>
      panel.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [820, 1180],
      [1440, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      /* The panel centres itself once it has opened or the screen has turned. */
      const offCentre = () =>
        panel.evaluate((element) => {
          const { top, height: tall } = element.getBoundingClientRect();
          return Math.abs(top - Math.max(10, (window.innerHeight - tall) / 2));
        });
      await expect.poll(offCentre).toBeLessThanOrEqual(1);
      await atRest();
      const root = (await panel.boundingBox())!;
      await panel.getByRole('button', { name: 'More' }).click();
      await atRest();
      const more = (await panel.boundingBox())!;
      await artifactShot(page, { path: testInfo.outputPath(`more-${mode}-${width}x${height}.png`), timeout: 400_000 });
      const bottom = more.y + more.height;
      expect(bottom).toBeLessThanOrEqual(height - 10);
      expect(more.y).toBeGreaterThanOrEqual(10);
      expect(more.height).toBeGreaterThanOrEqual(root.height);
      /* With no game behind the page there is no room to invite to. */
      if (half) {
        const [left, invite] = [
          (await panel.getByRole('button', { name: half }).boundingBox())!,
          (await panel.getByRole('button', { name: 'Invite' }).boundingBox())!,
        ];
        expect(invite.y).toBe(left.y);
        expect(invite.x).toBeGreaterThan(left.x + left.width);
        expect(Math.abs(invite.width - left.width)).toBeLessThanOrEqual(1);
        expect(invite.width).toBeGreaterThan(more.width / 3);
      } else await expect(panel.getByRole('button', { name: 'Invite' })).toHaveCount(0);
      await expect(panel.locator('.mf-body').getByRole('button').last()).toHaveText(last);
      if (height > 500) expect(await hidden()).toBe(0);
      else if ((await hidden()) > 0) expect(more.height).toBe(height - 20);
      /* The top edge moves only when the list would not fit below it. */
      if (Math.abs(more.y - root.y) > 1) expect(bottom).toBe(height - 10);
      await panel.getByRole('button', { name: 'Back' }).click();
    }
  });
}

/* Made-up packs, more than a screen can show at once. */
const CREDITS = [
  ['art', 'Harbour Tiles', 'Tile Example'],
  ['art', 'Lantern Props', 'Prop Example'],
  ['art', 'Meadow Sprites', 'Sprite Example'],
  ['code', 'Small Clock', 'Clock Example'],
  ['font', 'Round Letters', 'Letter Example'],
  ['music', 'Evening Songs', 'Song Example'],
  ['music', 'Ferry Themes', 'Theme Example'],
  ['sound effects', 'Sea Sounds', 'Wave Example'],
  ['sound effects', 'Wooden Doors', 'Door Example'],
  ['voices', 'Market Voices', 'Voice Example'],
].map(([role, title, maker]) => ({
  pack: title!.toLowerCase().replace(' ', '-'),
  title,
  licenseSource: 'LICENSE',
  attribution: maker,
  source: { label: maker, url: 'https://example.test/pack' },
  license: 'CC-BY-4.0',
  private: false,
  contributes: [role],
}));

/**
 * Waits until a list that scrolls softly has come to rest and its button knows: at the end it is switched off. On a busy
 * machine both can come late, so this counts drawn frames too, not only time.
 */
const settle = (list: Locator) =>
  list.evaluate(async (element) => {
    const foot = element.parentElement!.querySelector('.mf-foot')!;
    const buttonKnows = () =>
      foot.hasAttribute('inert') === element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
    for (let at = -1; at !== element.scrollTop || !buttonKnows();) {
      at = element.scrollTop;
      await new Promise((resolve) => setTimeout(resolve, 120));
      for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
    }
  });

/** The lines of the credits that stand clear of both soft bands now. */
const clearLines = (panel: Locator) =>
  panel.evaluate((element) => {
    const above = element.querySelector('.mf-head')!.getBoundingClientRect().bottom;
    const foot = element.querySelector('.mf-foot:not([inert])')?.getBoundingClientRect();
    const below = foot?.top ?? element.getBoundingClientRect().bottom;
    return [...element.querySelectorAll('.mf-body li > *')].flatMap((line, index) => {
      const { top, height } = line.getBoundingClientRect();
      return top + height / 2 > above && top + height / 2 < below ? [index] : [];
    });
  });

/** Goes from link to link like a controller, down and up again, and counts those that stay behind a soft band. */
const hiddenLinks = (list: Locator) =>
  list.evaluate((element) => {
    const panel = element.parentElement!;
    const above = panel.querySelector('.mf-head')!.getBoundingClientRect().bottom;
    const below = panel.querySelector('.mf-foot')!.getBoundingClientRect().top;
    const links = [...element.querySelectorAll('a')];
    return [...links, ...links.toReversed()].filter((link) => {
      link.focus();
      const { top, bottom } = link.getBoundingClientRect();
      const left = element.scrollHeight - element.scrollTop - element.clientHeight;
      return (top < above && element.scrollTop > 0) || (bottom > below && left > 1);
    }).length;
  });

/**
 * How much the rows change the heading's and the button's own patch of the screen (0 to 255), and whether a press there
 * would open a row's link.
 */
async function rowsBehind(page: Page, panel: Locator, part: Locator) {
  const { x, y, width, height } = (await part.boundingBox())!;
  const clip = { x: x - 4, y: y - 4, width: width + 8, height: height + 8 };
  const rows = panel.locator('.mf-body > *');
  const pixels = async () =>
    sharp(await page.screenshot({ clip }))
      .removeAlpha()
      .raw()
      .toBuffer();
  const link = await page.evaluate(
    ({ x, y, width, height }) =>
      [0, 0.25, 0.5, 0.75, 1].some((across) =>
        [0, 0.5, 1].some((down) => document.elementFromPoint(x + width * across, y + height * down)?.closest('li')),
      ),
    clip,
  );
  const shown = await pixels();
  await rows.evaluateAll((all) => all.forEach((row) => ((row as HTMLElement).style.visibility = 'hidden')));
  const bare = await pixels();
  await rows.evaluateAll((all) => all.forEach((row) => ((row as HTMLElement).style.visibility = '')));
  return { link, change: shown.reduce((most, value, index) => Math.max(most, Math.abs(value - bare[index]!)), 0) };
}

/* #3833, Kevin: "more clearly indicated scrolling via blurred gradient transition", "allow to expand to see more". */
test('Credits show that they go on, open to the full height and turn page by page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets each viewport itself');
  test.setTimeout(120_000);
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/credits?*', (route) => route.fulfill({ json: { version: 1, packs: CREDITS } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await openReadyGame(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const panel = page.locator('.mf-panel:visible');
  const atRest = () =>
    panel.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
  const shot = (name: string, width: number) =>
    artifactShot(page, { path: testInfo.outputPath(`credits-${name}-${width}.png`), timeout: 400_000 });
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await atRest();
    const top = () => panel.evaluate((element) => element.getBoundingClientRect().top);
    await expect
      .poll(async () => Math.abs((await top()) - Math.max(10, (height - (await panel.boundingBox())!.height) / 2)))
      .toBeLessThanOrEqual(1);
    const rootTop = await top();
    await panel.getByRole('button', { name: 'More' }).click();
    await panel.getByRole('button', { name: 'Credits' }).click();
    const last = panel.getByRole('link', { name: 'Market Voices' });
    await expect(last).toBeAttached();
    await atRest();
    const list = panel.locator('.mf-body');
    const foot = panel.locator('.mf-foot');
    const more = panel.getByRole('button', { name: 'Show more credits' });
    await expect(foot).not.toHaveAttribute('inert');
    expect(await foot.evaluate((element) => getComputedStyle(element, '::before').maskImage)).toContain('(to top,');
    await shot('closed', width);
    /* It opens where the menu was, down to the screen's edge, with the button on the band. */
    const closed = (await panel.boundingBox())!;
    expect(closed.y).toBeCloseTo(rootTop, 0);
    expect(closed.y + closed.height).toBeCloseTo(height - 10, 0);
    const button = (await more.boundingBox())!;
    expect(button.x + button.width / 2).toBeCloseTo(width / 2, 0);
    expect(button.y + button.height).toBeLessThan(height - 10);
    const read = new Set(await clearLines(panel));

    await more.click();
    await atRest();
    if (rootTop >= 100) {
      expect(await panel.boundingBox()).toMatchObject({ y: 10, height: height - 20 });
      expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
    }
    await settle(list);
    for (const line of await clearLines(panel)) read.add(line);
    await shot('open', width);
    /* Wherever the list stands, no name lies behind the heading or the button. */
    const start = await list.evaluate((element) => element.scrollTop);
    for (const at of [0, 40, 80, 120]) {
      await list.evaluate((element, top) => element.scrollTo({ top }), at);
      await settle(list);
      for (const part of [panel.getByRole('heading', { name: 'Credits' }), more]) {
        const { link, change } = await rowsBehind(page, panel, part);
        expect(link, `a link behind it at ${at}`).toBe(false);
        expect(change, `rows behind it at ${at}`).toBeLessThan(16);
      }
    }
    await list.evaluate((element, top) => element.scrollTo({ top }), start);
    /* Every press shows new lines and none is skipped, until the last one stands clear of the band. */
    for (let press = 0; press < 8 && (await foot.getAttribute('inert')) === null; press += 1) {
      const before = await list.evaluate((element) => element.scrollTop);
      await more.click();
      await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);
      await settle(list);
      for (const line of await clearLines(panel)) read.add(line);
    }
    await expect(foot).toHaveAttribute('inert', '');
    await expect(foot).toHaveCSS('opacity', '0');
    expect(read.size).toBe(await list.locator('li > *').count());
    await expect(panel.getByRole('button', { name: 'Back' })).toBeFocused();
    const end = (await last.boundingBox())!;
    expect(end.y + end.height).toBeLessThan(height - 10);
    await shot('end', width);
    expect(await hiddenLinks(list)).toBe(0);
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Back' }).click();
  }
});
