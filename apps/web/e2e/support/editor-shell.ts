import { readFileSync } from 'node:fs';

import { expect, type Page, type Route } from '@playwright/test';

import { outlines } from '../../../../packages/contracts/test/editor-outlines';
import { installAuthRoutes } from '../fixtures/auth-routes';
import { energyView } from '../fixtures/energy';
import { buildId, installGameApi } from './mock-game-api';
import { bridgeOrigin } from './visibility';

const board = new URL('../../../../docs/design/ux-canvas/project/', import.meta.url);
export const boardAsset = (path: string) => readFileSync(new URL(path, board));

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
  const shipped = async (route: Route) =>
    (await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/design/design.json` })).json();
  await page.route(`**/api/v1/games/game/builds/${buildId}/design`, async (route) =>
    route.fulfill({ json: { rev: 4, buildId, doc: await shipped(route) } }),
  );
  await page.route('**/api/v1/games/game/branches/main/editor/baseline', async (route) =>
    route.fulfill({ json: { rev: api.headRev, doc: await shipped(route), overrides: [] } }),
  );
  await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/manifest.json`, async (route) => {
    const fixture = await route.fetch({ url: `${bridgeOrigin}/g/game/${buildId}/manifest.json` });
    const { categories, controls } = outlines[game];
    const manifest = { ...((await fixture.json()) as object), editorCategories: categories, controls, ...extra };
    await asset(route, JSON.stringify(manifest), 'application/json');
  });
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
  await expect(page.getByRole('group', { name: 'Mode' })).toBeVisible();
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
