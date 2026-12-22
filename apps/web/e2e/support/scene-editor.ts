import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { build } from 'esbuild';

import { ids } from '../../../../services/api/test/budget/fixture';
import { asUser } from '../../../../services/api/test/helpers';
import { roots, setup } from '../../../../services/api/test/scenes-fixture';
import type { SceneGameState } from '../fixtures/scene-game';
import { openShell } from './editor-shell';
import { gameFrame } from './visibility';

const cube = readFileSync(new URL('../../../../packages/sdk/test/fixtures/cube.meshopt.glb', import.meta.url));

let game: Promise<Buffer> | undefined;
/** fixtures/scene-game.ts with the SDK, as a build ships it. */
const gameScript = () =>
  (game ??= build({
    entryPoints: [fileURLToPath(new URL('../fixtures/scene-game.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: { __GM_BUILD__: '"test"' },
    write: false,
  }).then(({ outputFiles }) => Buffer.from(outputFiles[0]!.contents)));

/** A game's checkout with models to place and no scene. The spec's `cleanupSceneRoots` removes it. */
function checkout(models: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-scenes-'));
  roots.push(root);
  const directory = join(root, 'games', 'dusk-helm');
  mkdirSync(join(directory, 'scenes'), { recursive: true });
  const assets = [...models].sort().map((name, index) => ({
    id: `t3:dusk-helm/models/${name}`,
    path: `${name}.glb`,
    source: 'vendored',
    sha256: String(index).repeat(64),
    license: 'fixture',
    rights: { uses: [], audience: 'private', redistribution: 'in-build', attribution: null },
    added: '2026-11-01',
  }));
  const lock = { version: 1, family: 'chunky-low-poly', pov: 'iso', assets };
  writeFileSync(join(directory, 'assets.lock.json'), JSON.stringify(lock));
  return root;
}

/** The scene routes as the API runs them, over a database and a checkout of their own. */
async function sceneRoutes(models: readonly string[]) {
  /* Browser preparation builds the API: its built routes spare Playwright from transforming the sources. */
  const [{ createApp }, { default: scenes, prefix }] = await Promise.all([
    import('../../../../services/api/dist/app/app.js'),
    import('../../../../services/api/dist/scenes/routes.js'),
  ]);
  const app = createApp(setup(checkout(models)));
  app.route(prefix, scenes);
  return async (method: string, path: string, body?: string | null) => {
    const response = await app.request(`${prefix}/games/${ids.game}${path}`, {
      method,
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      ...(body ? { body } : {}),
    });
    return { status: response.status, body: (await response.text()).replaceAll(ids.game, 'game') };
  };
}

/**
 * Editor v2 with a small SDK game that opens, checks and tries map scenes (fixtures/scene-game.ts), at its Map
 * category. Only the scene routes are the API's own; `call` sends them a request as the game's creator.
 */
export async function openSceneEditor(
  page: Page,
  models: readonly string[],
  /** What the game declares other than Goblin Cellar's outline does. */
  manifest: Record<string, unknown> = {},
) {
  const [script, request] = await Promise.all([gameScript(), sceneRoutes(models)]);
  const base = '/api/v1/games/game';
  const asset = (type: string, body: string | Buffer) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
    body,
  });
  /* Headless browsers may stop animation frames in a cross-origin frame. */
  const clock = 'window.requestAnimationFrame = (step) => setTimeout(() => step(performance.now()), 16)';
  const html = `<script>${clock}</script><script type="module" src="./scene-game.js"></script>`;
  await openShell(page, 'Goblin Cellar', {
    manifest: { dimension: '3d', ...manifest },
    async routes() {
      const files = '**/api/v1/artifacts/bytes/game/**';
      await page.route(`${files}/index.html*`, (route) => route.fulfill(asset('text/html', html)));
      await page.route(`${files}/scene-game.js`, (route) => route.fulfill(asset('text/javascript', script)));
      await page.route(`**${base}/scenery/assets/**`, (route) =>
        route.fulfill({ contentType: 'model/gltf-binary', body: cube }),
      );
      await page.route(
        ({ pathname }) => /^\/api\/v1\/games\/game\/(?:editor\/)?scenes(?:\/|$)/u.test(pathname),
        async (route) => {
          const sent = route.request();
          const { pathname, search } = new URL(sent.url());
          const answer = await request(sent.method(), `${pathname.slice(base.length)}${search}`, sent.postData());
          await route.fulfill({ ...answer, contentType: 'application/json' });
        },
      );
    },
  });
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  return {
    async call<T>(method: string, path: string, body?: unknown): Promise<T> {
      const answer = await request(method, path, body === undefined ? undefined : JSON.stringify(body));
      if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${answer.body}`);
      return JSON.parse(answer.body) as T;
    },
    /** What the game itself says: its mode, the scene it shows and the room its floor was made with. */
    async game(): Promise<SceneGameState | undefined> {
      const state = () => (window as unknown as { __sceneGame?(): SceneGameState }).__sceneGame?.();
      /* There is none while the page loads. */
      return gameFrame(page)
        ?.evaluate(state)
        .catch(() => undefined);
    },
  };
}
