import { expect, test, type Page } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installMenuData } from './support/game-menu-data';
import { buildId, installFrameAssetApi, installGameApi } from './support/mock-game-api';
import { bridgeOrigin } from './support/visibility';

/* #3818: in today's editor, More holds the app's own rows only; the tools and the game's settings are around the game. */

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

async function openEditor(page: Page, panels: boolean) {
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page);
  await installMenuData(page);
  await installFrameAssetApi(page);
  const head = { rev: 1, author: 'agent:12', updatedAt: '2026-12-21T12:00:00.000Z' };
  const scenes = ['cellar', 'crypt', 'kitchen', 'yard'].map((id) => ({ id, ...head, agents: {}, fields: {} }));
  await page.route('**/api/v1/games/game/editor/scenes', (route) => route.fulfill({ json: { scenes } }));
  const fixture = async (path: string) => {
    const response = await page.request.get(`${bridgeOrigin}/g/game/${buildId}/${path}`);
    return (await response.json()) as object;
  };
  if (panels) {
    const ids = ['map', 'arena', 'visuals', 'characters', 'tuning', 'audio'];
    const manifest = { ...(await fixture('manifest.json')), editorPanels: ids.map((id) => ({ id, controls: [] })) };
    const doc = await fixture('design/design.json');
    await page.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
      route.fulfill({ json: { rev: 4, buildId, doc } }),
    );
    await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, (route) =>
      route.fulfill({
        contentType: 'application/octet-stream',
        headers: { 'x-ogm-asset-content-type': 'application/json', 'x-ogm-transformed-integrity': 'identity' },
        body: JSON.stringify(manifest),
      }),
    );
  }
  await page.goto('/g/game?mode=edit&test');
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: panels ? 'Map' : 'Scenes', exact: true })).toBeVisible();
  return api;
}

/** Every visible part of the editor that overlaps another. */
const overlaps = (page: Page) =>
  page.evaluate(() => {
    const parts = [
      ...document.querySelectorAll(
        `.studio-menu-button, .editor-play-zone > *, .editor-history > *, .dev-panel-nav > *, .dev-panel,
        .scene-strip-toggle, .scene-strip:not(.is-hidden), .replay-viewer-toggle, .edit-workspace-chat-bubble,
        .library-composer aiur-composer, .edit-workspace-editor > summary, .editor-rail, .editor-palette`,
      ),
    ].filter((part) => part.checkVisibility({ visibilityProperty: true }) && part.id !== 'studio-editor-history');
    const boxes = parts.map((part) => part.getBoundingClientRect());
    return parts.flatMap((part, i) =>
      parts.slice(i + 1).flatMap((other, j) => {
        const [a, b] = [boxes[i]!, boxes[i + 1 + j]!];
        const apart = a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        return apart ? [] : [`${part.className} / ${other.className}`];
      }),
    );
  });

for (const panels of [false, true])
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [1440, 900],
  ] as const)
    test(`More has only the app's rows and no part overlaps, ${panels ? 'with' : 'without'} panels at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const api = await openEditor(page, panels);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      expect(await overlaps(page)).toEqual([]);

      const scenes = button(panels ? 'Map' : 'Scenes');
      await scenes.click();
      await expect(button('New scene')).toBeVisible();
      if (!panels) {
        /* The strip lay over Replay before; its tools stand clear of it. */
        expect((await overlaps(page)).filter((pair) => !pair.includes('replay-viewer-toggle'))).toEqual([]);
      } else expect(await overlaps(page)).toEqual([]);
      await scenes.click();

      /* The game's own switch, where this editor keeps the game's settings. */
      const settings = button('Settings');
      await settings.click();
      const dark = page.getByRole('switch', { name: 'Dark' });
      await expect(dark).toBeVisible();
      await expect(page.getByRole('switch', { name: 'Snap' })).toBeVisible();
      await page.getByRole('spinbutton', { name: 'Grid size' }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('spinbutton', { name: 'Grid size' })).toBeInViewport();
      expect(await overlaps(page)).toEqual([]);
      if (!panels) {
        /* The pencil's pieces, and then the chat, never lie over the settings. */
        await page.getByLabel('Game editor').click();
        expect(await overlaps(page)).toEqual([]);
        await page.getByLabel('Game editor').click();
        await button('Chat').click();
        await expect(dark).toHaveCount(0);
        await settings.click();
      }
      await dark.click();
      await expect(dark).toBeChecked();
      await expect.poll(() => api.transactions.length).toBe(1);

      await button('Undo').click();
      await expect(dark).not.toBeChecked();
      await button('Redo').click();
      await expect(dark).toBeChecked();
      await button('Place').click();
      await expect(button('Place')).toHaveAttribute('aria-pressed', 'true');
      await button('Select').click();
      await expect(button('Select')).toHaveAttribute('aria-pressed', 'true');
      await settings.click();

      await button('Menu').click();
      const menu = page.locator('.mf-panel:visible');
      await menu.getByRole('button', { name: 'More' }).click();
      const more = menu.locator('.mf-more');
      await expect(more.getByRole('button', { name: 'Invite' })).toBeVisible();
      const rows = await more
        .locator('button:visible, a:visible, input:visible, select:visible')
        .evaluateAll((all) => all.map((row) => row.getAttribute('aria-label') ?? row.textContent?.trim()));
      expect(rows).toEqual([
        'Share this moment',
        'Settings',
        expect.stringMatching(/^Minerals .*Gas /),
        'Sign out',
        'Invite',
        'Catalogue',
      ]);
    });
