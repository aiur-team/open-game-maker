import { readFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';
import type { CreateJobRequest } from '@ogm/contracts';

import type { Report } from '../src/features/bug-report/send';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { artifactShot } from './support/artifact-shot';
import { installMenuData, reviewGameId } from './support/game-menu-data';

type GameHook = { bridgeState: string };
type FixtureHook = { messages: Array<{ t: string }>; send(type: string, payload: object): void };

// eslint-disable-next-line no-restricted-properties
const bridgePort = process.env.OGM_WEB_BRIDGE_PORT ?? '10001';
const bridgeOrigin = `http://127.0.0.1:${bridgePort}`;
const still = 'data:image/webp;base64,UklGRjQAAABXRUJQVlA4ICgAAACwAgCdASoQABgAPpE4l0eloyIhMAgAsBIJaQAAeyAA/vYTUSR8cAAA';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === '127.0.0.1' || host === 'localhost' ? route.fallback() : route.abort();
  });
});

const viewports = [
  { name: 'portrait', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

async function openGame(page: Page, query: string, gameId = 'game') {
  await page.goto(`/g/${gameId}?${query}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => gameState(page).then((state) => state?.bridgeState), { timeout: 60_000 }).toBe('ready');
  await fixtureFrame(page).evaluate(() =>
    (window as Window & { __fixture: FixtureHook }).__fixture.send('load.frame', {}),
  );
}

function gameState(page: Page): Promise<GameHook | undefined> {
  return page.evaluate(() => (window as Window & { __ogmHost?: { game?: GameHook } }).__ogmHost?.game);
}

function fixtureFrame(page: Page) {
  const frame = page.frames().find((candidate) => candidate.url().startsWith(`${bridgeOrigin}/frame-bootstrap/`));
  if (!frame) throw new Error('Bridge fixture frame is missing');
  return frame;
}

function fixtureMessages(page: Page) {
  return fixtureFrame(page).evaluate(() =>
    (window as Window & { __fixture: FixtureHook }).__fixture.messages.map(({ t }) => t),
  );
}

/** Answer capture requests through the real host bridge without running a game engine. */
async function installBugCaptureFrame(page: Page) {
  const [template, manifest] = await Promise.all([
    readFile(new URL('./fixtures/bridge-game/index.html', import.meta.url), 'utf8'),
    readFile(new URL('./fixtures/bridge-game/manifest.json', import.meta.url), 'utf8'),
  ]);
  const body = template.replace("await (await fetch('./manifest.json')).json()", manifest).replace(
    "} else if (message.t === 'design.apply') {",
    `} else if (message.t === 'capture.still') {
      send('capture.frame', { image: ${JSON.stringify(still)} }, message.id);
    } else if (message.t === 'test.renderGameToText') {
      send('test.result', { ok: false, error: 'No simulation in this fixture' }, message.id);
    } else if (message.t === 'save.capture') {
      send('error', { code: 'save_unavailable', message: 'No save in this fixture' }, message.id);
    } else if (message.t === 'design.apply') {`,
  );
  // The app fetches game bytes from its own origin and hands them to the frame (registered after installFrameAssetApi).
  await page.route('**/api/v1/artifacts/bytes/game/*/index.html*', (route) =>
    route.fulfill({
      headers: {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': 'text/html',
        'x-ogm-transformed-integrity': 'identity',
        'cache-control': 'no-store',
      },
      body: body.replaceAll('new URL(document.referrer).origin', JSON.stringify(new URL(route.request().url()).origin)),
    }),
  );
}

for (const viewport of viewports) {
  test(`edit menu lists reviews, opens the game tools and keeps Energy in More in ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each phone viewport itself');
    test.setTimeout(900_000);
    await page.setViewportSize(viewport);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page, undefined, 'Goblin Cellar', reviewGameId);
    await installMenuData(page, reviewGameId);
    await installFrameAssetApi(page);
    await openGame(page, 'mode=edit&test', reviewGameId);

    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu.locator('.studio-menu-badge')).toBeVisible();
    await menu.click();
    const dialog = page.getByRole('dialog', { name: 'Menu' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Tasks, 1 open' })).toBeVisible();
    await page.waitForTimeout(800);
    await artifactShot(page, { path: testInfo.outputPath(`edit-menu-${viewport.name}.png`), timeout: 400_000 });
    await dialog.getByRole('button', { name: 'Tasks, 1 open' }).click();
    const reviews = page.getByRole('dialog', { name: 'Tasks' });
    await expect(reviews).toContainText('Liquid orbs, round 4');
    await reviews.getByRole('button', { name: 'Back' }).click();

    // Ticket 2155: the game's work and versions open in place; Energy waits in More.
    await dialog.getByRole('button', { name: /^Activity/ }).click();
    await expect(dialog.getByRole('button', { name: /Dusk and torch/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: /^Versions/ }).click();
    // Ticket 2041: Main opens in place and publishes its newest tested build.
    await dialog.getByRole('button', { name: /^Main/ }).click();
    await expect(dialog.getByRole('button', { name: /^Publish/ })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Back' }).click();
    // Ticket 1455: the game's copies and Fork this game open in place too.
    await dialog.getByRole('button', { name: /^Forks/ }).click();
    const forks = page.getByRole('dialog', { name: 'Forks' });
    await expect(forks.getByRole('button', { name: 'Fork this game' })).toBeEnabled();
    await forks.getByRole('button', { name: /Goblin Cellar Night/ }).click();
    const details = page.getByRole('dialog', { name: 'Fork details' });
    await expect(details.getByRole('button', { name: 'Play this fork' })).toBeEnabled();
    // Ticket 2340: an offered change can still be opened for review.
    await expect(details.getByRole('button', { name: 'Review offer' })).toBeEnabled();
    await page.waitForTimeout(400);
    await artifactShot(page, { path: testInfo.outputPath(`edit-forks-${viewport.name}.png`), timeout: 400_000 });
    await details.getByRole('button', { name: 'Back to forks' }).click();
    await forks.getByRole('button', { name: 'Back to game' }).click();
    await dialog.getByRole('button', { name: 'More' }).click();
    await expect(dialog.getByRole('link', { name: /^Minerals .*Gas / })).toBeVisible();
    await artifactShot(page, { path: testInfo.outputPath(`edit-more-${viewport.name}.png`), timeout: 400_000 });
    await dialog.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: 'Close menu' }).click();
    await expect(dialog).toBeHidden();
  });

  test(`play opens the bug report sheet, retries and resumes in ${viewport.name}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each phone viewport itself');
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ contentType: 'text/css; charset=utf-8', body: '' }),
    );
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await installFrameAssetApi(page);
    await installBugCaptureFrame(page);
    const reports: Report[] = [];
    const jobs: CreateJobRequest[] = [];
    const payloadRejected = viewport.name === 'landscape';
    await page.route('**/api/v1/reports', async (route) => {
      reports.push(route.request().postDataJSON());
      if (reports.length === 1) {
        await route.fulfill({ status: payloadRejected ? 413 : 500, json: { error: 'report_unavailable' } });
      } else {
        await route.fulfill({ status: 201, json: { reportId: 'report-1', capturesStored: payloadRejected ? 0 : 2 } });
      }
    });
    await page.route('**/api/v1/jobs', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      jobs.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { jobId: 'job-1' } });
    });
    await openGame(page, 'test');

    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menu).toBeVisible();
    expect(await menu.boundingBox()).toEqual({ x: viewport.width - 62, y: 14, width: 48, height: 48 });
    await menu.click();
    const dialog = page.getByRole('dialog', { name: /^(Paused|Game menu)$/ });
    await expect(dialog.getByRole('button', { name: 'Resume' })).toBeInViewport();
    await expect.poll(() => fixtureMessages(page)).toContain('lifecycle.pause');
    await dialog.getByRole('button', { name: 'Sound', exact: true }).click();
    await expect(dialog.getByRole('button', { name: /^(Mute|Unmute)$/ })).toBeVisible();
    await artifactShot(page, { path: testInfo.outputPath(`play-menu-${viewport.name}.png`), timeout: 400_000 });

    const report = dialog.getByRole('button', { name: 'Report a bug' });
    await report.click();
    const bug = page.getByRole('dialog', { name: 'Report a bug' });
    await expect(bug.getByRole('heading', { name: 'Report a bug' })).toBeVisible();
    await expect(bug).toBeInViewport({ ratio: 1 });
    await expect(dialog).toBeHidden();
    const cancel = bug.getByRole('button', { name: 'Cancel' });
    await expect(cancel).toBeFocused();
    if (viewport.name === 'portrait') await page.keyboard.press('Escape');
    else await cancel.click();
    await expect(dialog.getByRole('button', { name: 'Resume' })).toBeFocused();
    expect(await fixtureMessages(page)).not.toContain('lifecycle.resume');
    expect(reports).toEqual([]);

    await report.click();
    await expect(bug.getByText('Logs', { exact: true })).toBeVisible();
    await expect(bug.getByText('Private issue', { exact: true })).toBeVisible();
    const now = bug.getByRole('button', { name: /^Screenshot now/i });
    const fiveSeconds = bug.getByRole('button', { name: /^Screenshot 5 seconds ago/i });
    const tenSeconds = bug.getByRole('button', { name: /^Screenshot 10 seconds ago/i });
    await expect(now).toHaveAttribute('aria-pressed', 'true');
    await expect(fiveSeconds).toHaveAttribute('aria-pressed', 'true');
    await expect(tenSeconds).toHaveAttribute('aria-pressed', 'false');
    await fiveSeconds.click();
    await tenSeconds.click();

    const typed = bug.getByRole('textbox', { name: 'Describe the issue' });
    const typeInstead = bug.getByRole('button', { name: 'Type instead' });
    await expect(typed.or(typeInstead)).toBeVisible();
    if (await typeInstead.isVisible()) await typeInstead.click();
    const send = bug.getByRole('button', { name: 'Send', exact: true });
    await expect(send).toBeDisabled();
    const description = 'The goblin froze right after the gate opened';
    await typed.fill(description);
    await send.focus();
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await artifactShot(page, { path: testInfo.outputPath(`play-bug-${viewport.name}.png`), timeout: 400_000 });
    if (viewport.name === 'portrait') {
      await typed.press('Enter');
    } else {
      await send.click();
    }
    await expect(bug).toContainText(payloadRejected ? 'Not sent' : 'Delivery unconfirmed');
    expect(jobs).toEqual([]);
    if (payloadRejected) {
      await now.click();
      await tenSeconds.click();
    } else {
      await expect(now).toBeDisabled();
    }
    await bug.getByRole('button', { name: 'Retry' }).click();
    await expect(bug.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatchObject({
      text: expect.stringContaining(description),
      skipRepair: true,
      requestKey: expect.stringMatching(/^bug-/),
      captures: [
        { label: 'Now', image: still },
        { label: '−10 s', image: still },
      ],
    });
    if (payloadRejected) {
      expect(reports[1]).toMatchObject({ requestKey: reports[0]?.requestKey });
      expect(reports[1]).not.toHaveProperty('captures');
      expect(reports[1]).not.toHaveProperty('screenshot');
    } else {
      expect(reports[1]).toEqual(reports[0]);
    }
    expect(jobs).toEqual([
      expect.objectContaining({
        gameId: 'game',
        idempotencyKey: `edit:${reports[0]?.requestKey}`,
        plan: expect.objectContaining({ title: `Bug: ${description}` }),
      }),
    ]);
    await bug.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.getByRole('button', { name: 'Resume' }).click();
    await expect(dialog).toBeHidden();
    await expect(menu).toBeVisible();
    await expect.poll(() => fixtureMessages(page)).toContain('lifecycle.resume');
  });
}

for (const mode of ['play', 'edit'] as const) {
  test(`More opens downward and shows every row in ${mode}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets each viewport itself');
    test.setTimeout(120_000);
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page);
    await installMenuData(page);
    await installFrameAssetApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openGame(page, mode === 'play' ? 'test' : 'mode=edit&test');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const panel = page.locator('.mf-panel:visible');
    const hidden = () =>
      panel.locator('.mf-body').evaluate((body) => Math.max(0, body.scrollHeight - body.clientHeight));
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
      const root = (await panel.boundingBox())!;
      await panel.getByRole('button', { name: 'More' }).click();
      const more = (await panel.boundingBox())!;
      await artifactShot(page, { path: testInfo.outputPath(`more-${mode}-${width}x${height}.png`), timeout: 400_000 });
      const bottom = more.y + more.height;
      expect(bottom).toBeLessThanOrEqual(height - 10);
      expect(more.y).toBeGreaterThanOrEqual(10);
      expect(more.height).toBeGreaterThanOrEqual(root.height);
      if (height > 500) expect(await hidden()).toBe(0);
      else if ((await hidden()) > 0) expect(more.height).toBe(height - 20);
      /* The top edge moves only when the list would not fit below it. */
      if (Math.abs(more.y - root.y) > 1) expect(bottom).toBe(height - 10);
      await panel.getByRole('button', { name: 'Back' }).click();
    }
  });
}
