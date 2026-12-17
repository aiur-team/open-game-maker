import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';

type GameHook = { bridgeState: string };
type FixtureHook = { send(type: string, payload: object): void };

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

/*
 * Kevin, 2026-11-29 (#1618): on his iPhone the pause menu showed as a "Paused" top section above the game. A game
 * that failed while paused put its error layer over the menu, leaving only a 64px strip (the old top bar's height)
 * of the menu showing. Play has no top bar (#688): the hamburger floats over the game and the menu is a modal.
 */
for (const viewport of viewports) {
  test(`play never shows a top section at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each acceptance viewport itself');
    test.setTimeout(180_000);
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await openReadyGame(page);

    const menu = page.getByRole('button', { name: 'Menu' });
    await expectTopmost(page, menu);
    expect(await topEdgeElement(page)).toBe('IFRAME');
    const gameBox = await page.locator('.game-frame iframe').boundingBox();

    // Exercise the host pause panel requested by the game.
    await fixture(page).evaluate(() =>
      (window as Window & { __fixture: FixtureHook }).__fixture.send('host.pause', {}),
    );
    const paused = page.getByRole('dialog', { name: 'Paused' });
    await expectModal(page, paused);
    expect(await page.locator('.game-frame iframe').boundingBox()).toEqual(gameBox);

    // The game fails while the menu is open: the menu stays a whole modal on top, not a strip above the error.
    await failGame(page);
    await expect(page.locator('.screen-error')).toBeVisible();
    await expectModal(page, paused);
    await artifactShot(page, { path: testInfo.outputPath(`failed-menu-${viewport.width}x${viewport.height}.png`) });

    await paused.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(paused).toHaveCount(0);
    await expect(page.locator('.screen-error')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.screen-error').boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
    await expectTopmost(page, menu);
    await artifactShot(page, { path: testInfo.outputPath(`failed-${viewport.width}x${viewport.height}.png`) });

    await menu.click();
    await expectTopmost(page, page.getByRole('dialog', { name: /^(Paused|Game menu)$/ }));
  });
}

async function expectModal(page: Page, dialog: ReturnType<Page['getByRole']>): Promise<void> {
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expectTopmost(page, dialog);
  // The shade dims the whole screen down its edge: no other layer covers part of it (the old 64px strip did).
  const height = page.viewportSize()?.height ?? 0;
  for (const y of [8, 96, height / 2, height - 8]) {
    const onShade = await page.evaluate(
      (pointY) => document.elementFromPoint(2, pointY)?.closest('.platform-pause-shade') !== null,
      y,
    );
    expect(onShade, `shade at y=${Math.round(y)}`).toBe(true);
  }
}

/** Hit-tests the box's centre and its top and bottom bands, so a layer covering part of it fails. */
async function expectTopmost(page: Page, target: ReturnType<Page['getByRole']>): Promise<void> {
  await expect(target).toBeVisible();
  await expect
    .poll(() =>
      target.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [box.top + 4, box.top + box.height / 2, box.bottom - 4].every((y) =>
          element.contains(document.elementFromPoint(box.left + box.width / 2, y)),
        );
      }),
    )
    .toBe(true);
}

/** What is drawn across the top of the screen while playing: the game itself, with no bar above it. */
function topEdgeElement(page: Page): Promise<string> {
  return page.evaluate(() => document.elementFromPoint(window.innerWidth / 4, 8)?.tagName ?? '');
}

async function openReadyGame(page: Page): Promise<void> {
  await page.goto('/g/game?test');
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 30_000 }).toBe('ready');
  await fixture(page).evaluate(() => (window as Window & { __fixture: FixtureHook }).__fixture.send('load.frame', {}));
}

async function failGame(page: Page): Promise<void> {
  await fixture(page).evaluate(() =>
    (window as Window & { __fixture: FixtureHook }).__fixture.send('error', { code: 'crashed', message: 'crashed' }),
  );
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState)).toBe('error');
}

function fixture(page: Page) {
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
  if (!frame) throw new Error('Bridge fixture frame is missing');
  return frame;
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}
