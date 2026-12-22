import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

type GameHook = { bridgeState: string };
type FixtureHook = { messages: Array<{ t: string }>; send(type: string, payload: object): void };

// eslint-disable-next-line no-restricted-properties
const bridgePort = process.env.OGM_WEB_BRIDGE_PORT ?? '10001';
const bridgeOrigin = `http://127.0.0.1:${bridgePort}`;

test.use({ serviceWorkers: 'block' });
test.describe.configure({ mode: 'serial' });

const viewports = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
];

for (const viewport of viewports) {
  test(`play uses a full-screen game and one glass menu at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each acceptance viewport itself');
    test.setTimeout(300_000);
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await openReadyGame(page);

    await expect(page.locator('.play-bar')).toHaveCount(0);
    await expect(page.locator('.platform-pause-slot')).toHaveCount(0);
    await expect(page.locator('.play-title')).toHaveCount(0);
    await expect(page.locator('.build-badge')).toHaveCount(0);
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute('data-game-play', 'true');
    const glass = await menu.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        backdropFilter: style.backdropFilter,
        backgroundImage: style.backgroundImage,
        borderTopWidth: style.borderTopWidth,
      };
    });
    expect(glass.backdropFilter).not.toBe('none');
    expect(glass.backgroundImage).toContain('gradient');
    expect(glass.borderTopWidth).toBe('1px');

    const gameBox = await page.locator('.game-frame iframe').boundingBox();
    expect(gameBox).not.toBeNull();
    expect(gameBox?.x).toBe(0);
    expect(gameBox?.y).toBe(0);
    expect(gameBox?.width).toBe(viewport.width);
    expect(gameBox?.height).toBe(viewport.height);
    await artifactShot(page, {
      path: testInfo.outputPath(`play-${viewport.width}x${viewport.height}.png`),
      timeout: 120_000,
    });
    const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
    if (!frame) throw new Error('Bridge fixture frame is missing');
    await frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture.send('host.pause', {}));
    const pauseDialog = page.getByRole('dialog', { name: 'Paused' });
    await expect(pauseDialog).toBeVisible();
    const resumeFocus = pauseDialog.getByRole('button', { name: 'Resume', exact: true });
    await expect(resumeFocus).toBeFocused();
    await expect(resumeFocus).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Shift');
    await expect(resumeFocus).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('ArrowDown');
    await expect(pauseDialog.getByRole('button', { name: 'Restart' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(resumeFocus).toBeFocused();
    await pauseDialog.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await expect.poll(() => fixtureMessages(page)).toContain('lifecycle.pause');
    await expect(page.getByRole('group', { name: 'Menu' })).toBeHidden();
    for (const name of ['Resume', 'Restart', 'Leave game', 'Sound', 'Edit', 'Report a bug', 'More']) {
      await expect(pauseDialog.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(pauseDialog).toBeInViewport({ ratio: 1 });
    for (const name of ['Sound', 'Edit', 'Report a bug', 'More']) {
      const box = await pauseDialog.getByRole('button', { name, exact: true }).boundingBox();
      expect(box?.width).toBeCloseTo(48, 2);
      expect(box?.height).toBeCloseTo(48, 2);
    }
    const edit = await pauseDialog.getByRole('button', { name: 'Edit', exact: true }).boundingBox();
    const bug = await pauseDialog.getByRole('button', { name: 'Report a bug', exact: true }).boundingBox();
    const moreButton = await pauseDialog.getByRole('button', { name: 'More', exact: true }).boundingBox();
    expect(bug?.y).toBe(edit?.y);
    expect(bug?.y).toBe(moreButton?.y);
    expect(bug!.x).toBeGreaterThan(edit!.x);
    expect(bug!.x).toBeLessThan(moreButton!.x);
    const restart = await pauseDialog.getByRole('button', { name: 'Restart', exact: true }).boundingBox();
    const leave = await pauseDialog.getByRole('button', { name: 'Leave game', exact: true }).boundingBox();
    const resume = await pauseDialog.getByRole('button', { name: 'Resume', exact: true }).boundingBox();
    expect(leave?.y).toBe(resume?.y);
    expect(Math.abs(leave!.width - resume!.width)).toBeLessThanOrEqual(1);
    expect(restart!.width).toBeGreaterThan(resume!.width + leave!.width);
    await expect(pauseDialog.getByRole('button', { name: 'Leave game' })).toHaveCSS(
      'background-color',
      'rgb(247, 109, 103)',
    );
    const card = await pauseDialog.boundingBox();
    expect(restart!.y).toBeGreaterThan(resume!.y + resume!.height);
    expect(edit!.y).toBeGreaterThan(restart!.y + restart!.height);
    expect(card!.y + card!.height - (edit!.y + edit!.height)).toBeLessThanOrEqual(40);
    expect(card!.height).toBeLessThan(viewport.height - 40);
    await expect(pauseDialog.getByRole('slider')).toHaveCount(0);
    await artifactShot(page, {
      path: testInfo.outputPath(`menu-${viewport.width}x${viewport.height}.png`),
      timeout: 120_000,
    });
    // Sound grows the same panel downward (2155), and up as well only where it would not fit below (3745).
    await pauseDialog.getByRole('button', { name: 'Sound', exact: true }).click();
    const music = pauseDialog.getByRole('slider', { name: 'Music' });
    await expect(music).toBeInViewport();
    await expect(pauseDialog.getByRole('slider', { name: 'Game effects' })).toBeAttached();
    const sound = (await pauseDialog.boundingBox())!;
    expect(sound.y).toBeCloseTo(Math.min(card!.y, viewport.height - 10 - sound.height), 0);
    await artifactShot(page, {
      path: testInfo.outputPath(`menu-sound-${viewport.width}x${viewport.height}.png`),
      timeout: 120_000,
    });
    await pauseDialog.getByRole('button', { name: 'Sound', exact: true }).click();
    await expect(music).toHaveCount(0);
    await pauseDialog.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More' });
    await expect.poll(async () => (await more.boundingBox())!.height - card!.height).toBeGreaterThanOrEqual(-1);
    const menuRow = more.getByRole('group', { name: 'Menu' });
    await expect(menuRow.getByRole('button', { name: 'Invite', exact: true })).toBeVisible();
    for (const name of ['Leave game', 'Edit', 'Ask for a change', 'Report a problem']) {
      await expect(menuRow.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await artifactShot(page, {
      path: testInfo.outputPath(`more-${viewport.width}x${viewport.height}.png`),
      timeout: 120_000,
    });
    expect(await fixtureMessages(page)).not.toContain('lifecycle.resume');
    await more.getByRole('button', { name: 'Back' }).click();
    await expect(pauseDialog).toBeVisible();
    await expect(page.getByRole('group', { name: 'Menu' })).toBeHidden();

    if (viewport.width === 844) return;

    await pauseDialog.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/mode=edit/);
    await expect.poll(() => fixtureMessages(page)).toContain('lifecycle.resume');
    await artifactShot(page, {
      path: testInfo.outputPath(`edit-${viewport.width}x${viewport.height}.png`),
      timeout: 120_000,
    });

    await page.getByRole('button', { name: /Play/ }).click();
    await expect(page.locator('.play-bar')).toHaveCount(0);
  });
}

test('play menu stays readable over light artwork', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop covers the shared glass styling');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await openReadyGame(page);
  const menu = page.getByRole('button', { name: 'Menu' });
  // Over white artwork the pale icon must stay readable.
  const contrast = await menu.evaluate((element) => {
    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    const luminance = (colour: string, background: string) => {
      context.fillStyle = background;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    };
    const background = luminance(style.backgroundColor, 'white');
    const foreground = luminance(style.color, 'white');
    return (foreground + 0.05) / (background + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});

test('More holds credits and keeps the studio tray hidden until returning to pause', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop covers the shared menu interaction');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await openReadyGame(page);
  // Ticket 2155: the orb opens the same play menu a game's own pause request does.
  await page.getByRole('button', { name: 'Menu' }).click();
  const paused = page.getByRole('dialog', { name: 'Paused' });
  const menuRow = page.getByRole('group', { name: 'Menu' });
  await paused.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Credits' }).click();
  const credits = page.getByRole('dialog', { name: 'Credits' });
  await expect(
    credits.getByText('Loading…').or(credits.locator('.credits-list, [role="alert"]')).first(),
  ).toBeVisible();
  await expect(menuRow).toBeHidden();
  await credits.getByRole('button', { name: 'Back' }).click();
  await page.keyboard.press('Escape');
  await expect(paused).toBeVisible();
});

test('opening the menu while connecting to a room does not pause the game', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop covers the room lifecycle rule');
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  let releaseGrant!: () => void;
  const grantPending = new Promise<void>((resolve) => {
    releaseGrant = resolve;
  });
  await page.route('**/api/v1/rooms/*/grant', async (route) => {
    await grantPending;
    await route.abort();
  });
  try {
    await page.goto('/g/game?room=room-1&test');
    await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 30_000 }).toBe('ready');
    const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
    if (!frame) throw new Error('Bridge fixture frame is missing');
    await frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture.send('load.frame', {}));

    await page.getByRole('button', { name: 'Menu' }).click();
    const gameMenu = page.getByRole('dialog', { name: 'Game menu' });
    await expect(gameMenu).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Paused' })).toHaveCount(0);
    await expect(gameMenu.getByRole('button', { name: 'Restart' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Menu' })).toBeHidden();
    expect(await fixtureMessages(page)).not.toContain('lifecycle.pause');
    // No path may strand the player: the menu closes while the room is still connecting.
    await gameMenu.getByRole('button', { name: 'Resume' }).click();
    await expect(gameMenu).toHaveCount(0);
  } finally {
    releaseGrant();
  }
});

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
    await shot('closed', width);
    /* It opens where the menu was, down to the screen's edge, with the button on the band. */
    const closed = (await panel.boundingBox())!;
    expect(closed.y).toBeCloseTo(rootTop, 0);
    expect(closed.y + closed.height).toBeCloseTo(height - 10, 0);
    const button = (await more.boundingBox())!;
    expect(button.x + button.width / 2).toBeCloseTo(width / 2, 0);
    expect(button.y + button.height).toBeLessThan(height - 10);

    await more.click();
    await atRest();
    if (rootTop >= 100) {
      expect(await panel.boundingBox()).toMatchObject({ y: 10, height: height - 20 });
      expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
    }
    await shot('open', width);
    /* Every press shows new lines and none is skipped, until the last one stands clear of the band. */
    for (let press = 0; press < 8 && (await foot.getAttribute('inert')) === null; press += 1) {
      const before = await list.evaluate((element) => element.scrollTop);
      await more.click();
      await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(before);
      await list.evaluate(async (element) => {
        for (let at = -1; at !== element.scrollTop;) {
          at = element.scrollTop;
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      });
      const moved = (await list.evaluate((element) => element.scrollTop)) - before;
      expect(moved).toBeLessThanOrEqual(height - 20 - 2 * (await foot.evaluate((element) => element.offsetHeight)));
    }
    await expect(foot).toHaveAttribute('inert', '');
    await expect(panel.getByRole('button', { name: 'Back' })).toBeFocused();
    const end = (await last.boundingBox())!;
    expect(end.y + end.height).toBeLessThan(height - 10);
    await shot('end', width);
    await panel.getByRole('button', { name: 'Back' }).click();
    await panel.getByRole('button', { name: 'Back' }).click();
  }
});

async function openReadyGame(page: Page): Promise<void> {
  await page.goto('/g/game?test');
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 30_000 }).toBe('ready');
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
  if (!frame) throw new Error('Bridge fixture frame is missing');
  await frame.evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture.send('load.frame', {}));
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

async function fixtureMessages(page: Page): Promise<string[]> {
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
  if (!frame || frame.isDetached()) return [];
  try {
    return await frame.evaluate(() =>
      (window as Window & { __fixture: FixtureHook }).__fixture.messages.map(({ t }) => t),
    );
  } catch {
    return [];
  }
}
