import type { EnergyView } from '@ogm/contracts/browser';
import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';
import { bridgeState, gameFrame } from './support/visibility';

type Box = { x: number; y: number; width: number; height: number };

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

// The live frame stays full size as the editor composer moves between its inline bar, sheet and dock.
for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
]) {
  test(`the editor keeps one composer across its chat layouts at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
    await page.setViewportSize(viewport);
    await openEditor(page);
    await expect(page.getByRole('group', { name: 'Game orientation' })).toHaveCount(0);
    const docked = viewport.width > viewport.height;
    const composer = page.locator('.edit-workspace-chat aiur-composer');
    const chat = page.locator('.edit-workspace-chat');
    await expect(composer).toBeVisible();
    if (docked) await page.getByRole('button', { name: 'Minimise' }).click();
    await expect(chat).not.toHaveClass(/is-open/);
    await expect(composer).toHaveCount(1);
    await expect(page.locator('#edit-tool-panel')).toBeHidden();
    const tools = page.getByRole('toolbar', { name: 'Tools' });
    const compact = viewport.width > viewport.height && viewport.height <= 500;
    const mode = compact ? '.ogm-editor-compact-mode' : '.ogm-editor-top-bar .ogm-glass-segmented';
    await expect(tools.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(tools.getByRole('button', { name: 'Scenes' })).toHaveCount(compact ? 0 : 1);

    const frame = await box(page, '.game-stage');
    expect(frame.width, 'preview width').toBeGreaterThanOrEqual(viewport.width - 1);
    expect(frame.y + frame.height, 'preview reaches the bottom').toBeGreaterThanOrEqual(viewport.height - 1);
    expect(frame.y, 'preview starts under the top bar').toBeLessThanOrEqual(100);

    const parts = {
      back: await box(page, '.ogm-editor-back'),
      mode: await box(page, mode),
      resources: await box(page, '.ogm-editor-top-bar .ogm-glass-resources'),
      menu: await box(page, '.ogm-editor-menu'),
      tools: await box(page, '.ogm-glass-tool-rail'),
      chat: await box(page, '.edit-workspace-chat aiur-composer'),
      strip: await box(page, '.ogm-editor-strip'),
    };
    const names = Object.keys(parts) as (keyof typeof parts)[];
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(i + 1)) {
        expect(intersects(parts[a], parts[b]), `${a} overlaps ${b}`).toBe(false);
      }
    }
    expect(parts.strip.y + parts.strip.height, 'strip above the composer').toBeLessThanOrEqual(parts.chat.y);
    expect(parts.chat.y + parts.chat.height, 'composer at the bottom').toBeGreaterThan(viewport.height - 80);
    await testInfo.attach(`edit-closed-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });

    await composer.locator('textarea').fill('Keep my draft');
    await page.getByRole('button', { name: /^Chat/ }).click();
    const sheet = await box(page, '.edit-workspace-chat');
    await expect(chat).toHaveClass(/is-open/);
    await expect(composer).toHaveCount(1);
    await expect(composer.locator('textarea')).toHaveValue('Keep my draft');
    if (docked) {
      const liveFrame = await box(page, '.game-stage');
      expect(Math.abs(liveFrame.x + liveFrame.width - sheet.x), 'the playable frame ends at the dock').toBeLessThan(2);
    }
    expect(sheet.y + sheet.height, 'sheet sits on the bottom').toBeGreaterThanOrEqual(viewport.height - 1);
    if (viewport.width === 844) await expect(page.locator('.ogm-editor-strip')).toBeHidden();
    await testInfo.attach(`edit-open-${viewport.width}x${viewport.height}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await page.getByRole('button', { name: 'Minimise' }).click();
    await expect(chat).not.toHaveClass(/is-open/);
    await expect(composer.locator('textarea')).toHaveValue('Keep my draft');
  });
}

test('turning the phone turns the edit preview', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  const portrait = await box(page, '.game-stage');
  expect(ratio(portrait)).toBeLessThan(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(async () => ratio(await box(page, '.game-stage'))).toBeGreaterThan(1);
});

test.describe('touch edit', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('leaves the bottom of the playable frame clear of the inline editor controls', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one Chromium run covers this touch viewport');
    await openEditor(page);
    await expect
      .poll(async () => {
        const frame = await box(page, '.edit-workspace-game .game-frame');
        const strip = await box(page, '.ogm-editor-strip');
        return frame.y + frame.height - strip.y;
      })
      .toBeLessThanOrEqual(1);
  });
});

test('the editor Activity banner leaves Replay usable in phone portrait', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page, { runningWorker: true });
  await expect(page.getByRole('button', { name: '1 agent working on this game' })).toBeVisible();

  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  const replay = page.getByRole('region', { name: 'Replay viewer' });
  await expect(replay).toBeVisible();
  await replay.getByRole('button', { name: 'Close replay viewer' }).click();
  await expect(replay).toHaveCount(0);
});

test('the in-game Back control leaves Replay usable without an Activity banner', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openEditor(page);
  await expect.poll(() => bridgeState(page), { timeout: 30_000 }).toBe('ready');
  await gameFrame(page)!.evaluate(() => {
    const { __fixture } = window as unknown as { __fixture: { send(type: string, payload: unknown): void } };
    __fixture.send('host.back', { enabled: true, label: 'In-game Back' });
  });
  await expect(page.getByRole('button', { name: 'In-game Back' })).toBeVisible();
  await expect(page.getByRole('button', { name: /working on this game/ })).toHaveCount(0);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    const back = await box(page, '.edit-game-back');
    expect(intersects(back, await box(page, '.replay-viewer-toggle'))).toBe(false);
    await page.getByRole('button', { name: 'Replay', exact: true }).click();
    expect(intersects(back, await box(page, '.replay-viewer'))).toBe(false);
    const replay = page.getByRole('region', { name: 'Replay viewer' });
    await replay.getByRole('button', { name: 'Close replay viewer' }).click();
    await expect(replay).toHaveCount(0);
  }
});

test('the editor menu stays on-screen with large text and full resource balances', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the test sets its own viewport');
  await page.setViewportSize({ width: 390, height: 844 });
  const reading = { stale: false, usedPercent: 0, basis: 'reported' as const, observedAt: null, resetsAt: null };
  const energy: EnergyView = {
    level: 'healthy',
    preference: 'balanced',
    windows: [],
    services: [],
    sources: [
      { ...reading, id: 'codex:test', label: 'Codex' },
      { ...reading, id: 'fal', label: 'fal' },
    ],
  };
  await openEditor(page, { energy });
  await expect(
    page.getByRole('button', { name: /Minerals 100 percent remaining, Gas 100 percent remaining/ }),
  ).toBeVisible();
  await page.evaluate(() => document.documentElement.style.setProperty('--ogm-text-scale', '2'));
  for (const width of [360, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const menu = await box(page, '.ogm-editor-menu');
    expect(menu.x + menu.width).toBeLessThanOrEqual(width);
    expect(intersects(menu, await box(page, '.ogm-glass-resources'))).toBe(false);
  }
});

async function openEditor(
  page: Page,
  { energy, runningWorker }: { energy?: EnergyView; runningWorker?: boolean } = {},
) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' } }),
  );
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ status: 403, json: {} }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/games/game/branches', (route) => route.fulfill({ json: { branches: [] } }));
  await page.route('**/api/v1/games', (route) =>
    route.fulfill({ json: { games: runningWorker ? [{ id: 'game', title: 'Goblin Cellar', ownerId: 'u1' }] : [] } }),
  );
  if (runningWorker) {
    await page.route('**/api/v1/games/game/workers', (route) =>
      route.fulfill({
        json: { workers: [{ ticket: '12', title: 'Build the cellar', percent: 50, etaSeconds: 10, running: true }] },
      }),
    );
  }
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
  if (energy) await page.route('**/api/v1/energy', (route) => route.fulfill({ json: energy }));
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.edit-workspace')).toBeVisible();
}

async function box(page: Page, selector: string): Promise<Box> {
  const element = page.locator(selector);
  await expect(element).toBeVisible();
  const found = await element.boundingBox();
  expect(found, `${selector} is laid out`).not.toBeNull();
  return found!;
}

function ratio(b: Box) {
  return b.width / b.height;
}

function intersects(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
