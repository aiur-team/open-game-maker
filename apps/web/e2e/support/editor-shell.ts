import { readFileSync } from 'node:fs';

import { expect, type Page, type Route } from '@playwright/test';

import { outlines } from '../../../../packages/contracts/test/editor-outlines';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { energyView } from '../fixtures/energy';
import { buildId, installGameApi } from './mock-game-api';
import { bridgeOrigin } from './visibility';

const board = new URL('../../../../docs/design/ux-canvas/project/', import.meta.url);
export const boardAsset = (path: string) => readFileSync(new URL(path, board));

/** What closes the open chat: an X beside the game on a computer. */
export const closesChat = /^(?:Minimise|Close the chat)$/u;

/**
 * Opens the conversation. On a computer only a sent message does that, and one that is open stays open there: a spec
 * that sends nothing opens it in a narrower window first.
 */
export async function openConversation(page: Page): Promise<void> {
  const size = page.viewportSize()!;
  if (size.width >= 1024) await page.setViewportSize({ ...size, width: 1000 });
  await page.locator('#edit-chat aiur-composer textarea').filter({ visible: true }).click();
  if (size.width < 1024) return;
  await expect(page.locator('#edit-chat')).not.toHaveClass(/library-composer/);
  await page.setViewportSize(size);
}

/** A fixture game that declares one of the contract's five outlines, as the boards draw them, open in the editor. */
export async function openShell(
  page: Page,
  game: keyof typeof outlines,
  {
    stage,
    manifest: extra,
    routes,
  }: {
    stage?: string;
    manifest?: Record<string, unknown>;
    /** Answers of the spec's own, which win over the ones here. */
    routes?: (page: Page) => Promise<void>;
  } = {},
) {
  /* Players get the shell once every place it uses has its module; a spec for one of them opens it before that. */
  await page.addInitScript(() => localStorage.setItem('ogm.editor.shell', 'preview'));
  await installAuthRoutes(page, { signedIn: true });
  const api = await installGameApi(page, undefined, game);
  await page.route('**/api/v1/energy', (route) => route.fulfill({ json: energy }));
  /* Read once, up front: a page that reloads or closes while a handler still fetches would fail the test. */
  const read = async (file: string) =>
    (await page.request.get(`${bridgeOrigin}/g/game/${buildId}/${file}`)).json() as Promise<object>;
  const [doc, fixture] = [await read('design/design.json'), await read('manifest.json')];
  await page.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
    route.fulfill({ json: { rev: 4, buildId, doc } }),
  );
  await page.route('**/api/v1/games/game/branches/main/editor/baseline', (route) =>
    route.fulfill({ json: { rev: api.headRev, buildId, doc, overrides: [], released: true, live: null } }),
  );
  const { categories, controls } = outlines[game];
  const manifest = JSON.stringify({ ...fixture, editorCategories: categories, controls, ...extra });
  await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, (route) =>
    asset(route, manifest, 'application/json'),
  );
  /* The category tiles are the build's own pictures. */
  await page.route(`**/api/v1/artifacts/media/d/game/${buildId}/media/editor/*`, (route) => {
    const name = /arena\.\w+$/u.test(route.request().url()) ? 'arena' : 'map';
    return route.fulfill({ contentType: 'image/jpeg', body: boardAsset(`assets/ev2/cat-gc-${name}.jpg`) });
  });
  if (stage) {
    /* The board's picture of the running game, so a capture can sit beside its artboard. */
    await page.addInitScript(
      (picture) => {
        if (location.pathname.startsWith('/frame-bootstrap/'))
          document.addEventListener('DOMContentLoaded', () => {
            const canvas = document.getElementById('canvas');
            canvas?.replaceChildren();
            canvas?.style.setProperty('background', `url(${picture}) center / cover`);
          });
      },
      `data:image/jpeg;base64,${boardAsset(stage).toString('base64')}`,
    );
  }
  await routes?.(page);
  await page.goto('/g/game?mode=edit&test');
  /* The editor's own Mode, with Play in it: a game may have a setting of that name, which is there a moment later. */
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(page.getByRole('group', { name: 'Mode' }).filter({ has: play })).toBeVisible();
  await expect(page.locator('.ogm-board.ev')).toBeVisible();
  return api;
}

/* The boards' bar shows Minerals 62 and Gas 40. */
const source = (id: string, usedPercent: number) => ({
  ...{ id, label: id, usedPercent, resetsAt: null, basis: 'measured', observedAt: null, stale: false },
});
const energy = { ...energyView, sources: [source('claude:max', 38), source('fal', 60)] };

function asset(route: Route, body: string, type: string) {
  return route.fulfill({
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'x-ogm-asset-content-type': type,
      'x-ogm-transformed-integrity': 'identity',
      'cache-control': 'no-store',
    },
    body,
  });
}
