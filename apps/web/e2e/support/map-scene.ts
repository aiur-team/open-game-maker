import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Page } from '@playwright/test';

import type { SceneDoc, SceneHead, SceneRevision } from '@ogm/contracts/browser';
import { commitScene, emptyScene } from '@ogm/design-log';

import { installAuthRoutes } from '../fixtures/auth-routes';
import { spritePng, type Shape } from './map-sprites';
import { installGameApi } from './mock-game-api';

/* A map scene in the editor of a game that declares no categories: its address opens it. */

export const proof = process.env.OGM_MAP_PROOF; // eslint-disable-line no-restricted-properties -- local proof runs only

type Fixture = { doc: SceneDoc; sprites: Record<string, Record<string, () => Buffer>> };

const SYNTHETIC: Record<string, { shape: Shape; rgb: [number, number, number] }> = {
  't3:fixture/tiles/ground-a1': { shape: 'floor', rgb: [92, 140, 70] },
  't3:fixture/tiles/ground-b1': { shape: 'floor', rgb: [150, 120, 80] },
  't3:fixture/tiles/wall-a1': { shape: 'wall', rgb: [120, 116, 130] },
  't3:fixture/tiles/stone-a1': { shape: 'decor', rgb: [150, 150, 150] },
  't3:fixture/tiles/chest-a1': { shape: 'decor', rgb: [220, 170, 60] },
};

function synthetic(): Fixture {
  const floor: Record<string, { asset: string; facing: string }> = {};
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) floor[`${x},${y}`] = { asset: 't3:fixture/tiles/ground-a1', facing: 'E' };
  const wall: Record<string, { asset: string; facing: string }> = {};
  for (let x = 0; x < 8; x++) wall[`${x},0`] = { asset: 't3:fixture/tiles/wall-a1', facing: 'E' };
  const doc: SceneDoc = {
    ...emptyScene('dusk-helm', 'goblin-cave', 'smallscaleint'),
    bounds: { width: 8, height: 8 },
    layers: {
      floor: { kind: 'tiles', order: 0, tiles: floor },
      wall: { kind: 'tiles', order: 1, tiles: wall },
      decor: { kind: 'tiles', order: 2, tiles: { '5,5': { asset: 't3:fixture/tiles/stone-a1', facing: 'E' } } },
      roof: { kind: 'tiles', order: 3, tiles: {} },
      spawns: { kind: 'objects', order: 4 },
    },
  };
  const sprites = Object.fromEntries(
    Object.entries(SYNTHETIC).map(([asset, { shape, rgb }]) => [
      asset,
      Object.fromEntries(['E', 'N', 'W', 'S'].map((facing) => [facing, () => spritePng(shape, rgb, facing)])),
    ]),
  );
  return { doc, sprites };
}

/** A real scene staged locally: `scene.json` holds `{ doc, sprites: { asset: { facings: { E: 'file.png' } } } }`. */
function staged(dir: string): Fixture {
  const scene = JSON.parse(readFileSync(join(dir, 'scene.json'), 'utf8')) as {
    doc: SceneDoc;
    sprites: Record<string, { facings: Record<string, string> }>;
  };
  const sprites = Object.fromEntries(
    Object.entries(scene.sprites).map(([asset, { facings }]) => [
      asset,
      Object.fromEntries(
        Object.entries(facings).map(([facing, file]) => [facing, () => readFileSync(join(dir, file))]),
      ),
    ]),
  );
  return { doc: scene.doc, sprites };
}

export const real = proof !== undefined && existsSync(join(proof, 'scene.json'));
export const fixture = real ? staged(proof) : synthetic();
export const pieces = {
  ground: real
    ? 't1:smallscaleint-fantasy-tileset-2d-isometric/tiles/environment/ground-e1@2026-11-01'
    : 't3:fixture/tiles/ground-b1',
  chest: real
    ? 't1:smallscaleint-fantasy-tileset-2d-isometric/tiles/environment/chest-a1@2026-11-01'
    : 't3:fixture/tiles/chest-a1',
};

/** Free cells for the chest, a rock to delete and a strip of ground to repaint, on each scene. */
export const at = real
  ? {
      place: [6, 6],
      via: [7, 5],
      to: [7, 4],
      rock: [1, 6],
      strip: [
        [5, 3],
        [5, 4],
        [5, 5],
      ],
    }
  : {
      place: [2, 4],
      via: [3, 3],
      to: [4, 2],
      rock: [5, 5],
      strip: [
        [1, 2],
        [1, 3],
        [1, 4],
      ],
    };

type Store = { head: SceneHead; log: SceneRevision[] };

export async function installScene(page: Page, store: Store) {
  const saves: { baseRev: number; doc: SceneDoc }[] = [];
  const sprites = Object.fromEntries(
    Object.entries(fixture.sprites).map(([asset, facings]) => [
      asset,
      {
        facings: Object.fromEntries(
          Object.keys(facings).map((facing) => [
            facing,
            `/api/v1/games/game/scenery/assets/${encodeURIComponent(asset)}/${facing}.png`,
          ]),
        ),
      },
    ]),
  );
  await page.route('**/api/v1/games/game/scenery/assets/**', (route) => {
    const [asset, file] = new URL(route.request().url()).pathname.split('/').slice(-2) as [string, string];
    const image = fixture.sprites[decodeURIComponent(asset)]?.[file.replace('.png', '')];
    return image ? route.fulfill({ contentType: 'image/png', body: image() }) : route.fulfill({ status: 404 });
  });
  await page.route('**/api/v1/games/game/editor/scenes', (route) =>
    route.fulfill({
      json: {
        scenes: [
          {
            id: 'goblin-cave',
            rev: store.head.rev,
            author: store.log.at(-1)!.author,
            updatedAt: store.log.at(-1)!.createdAt,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/games/game/editor/scenes/goblin-cave', (route) =>
    route.fulfill({ json: { rev: store.head.rev, doc: store.head.doc, author: store.log.at(-1)!.author, sprites } }),
  );
  await page.route('**/api/v1/games/game/editor/scenes/goblin-cave/revisions', (route) => {
    const body = route.request().postDataJSON() as { baseRev: number; doc: SceneDoc; label: string };
    saves.push(body);
    const result = commitScene({ ...store, ...body, author: 'kevin', source: 'editor', now: new Date() });
    if (!result.ok) return route.fulfill({ status: 409, json: { error: 'scene_conflict' } });
    if (result.revision) {
      store.head = result.head;
      store.log.push(result.revision);
    }
    return route.fulfill({ json: { rev: result.head.rev, doc: result.head.doc, saved: result.revision !== null } });
  });
  return saves;
}

/** The scene as an agent left it: revision 1, before Kevin opens it. */
export function agentScene(): Store {
  const first = commitScene({
    head: { rev: 0, doc: emptyScene('dusk-helm', 'goblin-cave', 'smallscaleint') },
    log: [],
    doc: fixture.doc,
    baseRev: 0,
    author: 'agent:1208',
    source: 'cli',
    label: 'convert the goblin cave',
    now: new Date('2026-11-22T00:00:00Z'),
  });
  if (!first.ok || !first.revision) throw new Error('fixture scene');
  return { head: first.head, log: [first.revision] };
}

export async function openEditor(page: Page) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page, undefined, 'Dusk Helm');
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' } }),
  );
  await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ status: 403, json: {} }));
  await page.route('**/api/v1/notifications?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/games/game/branches', (route) => route.fulfill({ json: { branches: [] } }));
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));
}

/** Where a cell's ground diamond is centred on screen, from the canvas's view transform. */
async function cellPoint(page: Page, x: number, y: number) {
  const canvas = page.locator('canvas[aria-label="Map"]');
  await expect(canvas).toHaveAttribute('data-view', /./);
  const [scale, offsetX, offsetY] = (await canvas.getAttribute('data-view'))!.split(' ').map(Number) as [
    number,
    number,
    number,
  ];
  const box = (await canvas.boundingBox())!;
  const height = fixture.doc.bounds!.height;
  return {
    x: box.x + offsetX + (height * 64 + (x - y) * 64) * scale,
    y: box.y + offsetY + (64 + (x + y) * 32) * scale,
  };
}

export async function tap(page: Page, x: number, y: number) {
  const point = await cellPoint(page, x, y);
  await page.mouse.click(point.x, point.y);
}

export async function drag(page: Page, cells: readonly (readonly [number, number])[]) {
  const [first, ...rest] = cells;
  const start = await cellPoint(page, first![0], first![1]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const [x, y] of rest) {
    const point = await cellPoint(page, x, y);
    await page.mouse.move(point.x, point.y, { steps: 6 });
  }
  await page.mouse.up();
}

export async function still(
  page: Page,
  name: string,
  testInfo: { attach(name: string, options: { body: Buffer; contentType: string }): Promise<void> },
) {
  await page.waitForTimeout(150);
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: 'image/png' });
  if (proof) {
    mkdirSync(join(proof, 'out'), { recursive: true });
    writeFileSync(join(proof, 'out', `${name}.png`), body);
  }
}
