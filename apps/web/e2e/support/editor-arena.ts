import { fileURLToPath } from 'node:url';

import type { Locator, Page, Route } from '@playwright/test';
import { build } from 'esbuild';

import type { ArenaGameState } from '../fixtures/arena-game';
import { boxGlb } from '../fixtures/glb.mjs';
import { boardAsset, openShell } from './editor-shell';
import { gameFrame } from './visibility';

/* The editor over a real SDK game with an arena (../fixtures/arena-game.ts): 8 by 16 cells inside walls, one thing to a cell. */
const COLUMNS = 8;
const ROWS = 16;

export type Point = { x: number; y: number };

const asset = (id: string, title: string, picture: string) => ({
  ...{ id, title, kind: 'model', license: 'CC0', aiGenerated: false, usedIn: [] },
  pack: { id: /:([^/]+)/u.exec(id)![1]!, title: 'Pack' },
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: `/api/catalog/media/${picture}.png` },
});
const box = {
  rigId: 'box',
  previews: { thumb: '/api/catalog/media/goblin-scout.png', source: '/api/catalog/media/box.glb' },
};
const idle = {
  ...asset('t1:example-pack/moves@1', 'Moves', ''),
  ...{ kind: 'animation', targetRigId: 'box', previews: { source: '/api/catalog/media/moves.glb' } },
  clips: [{ name: 'Idle', duration_s: 1, canonical: 'idle' }],
};
const catalogue = [
  { ...asset('t1:example-pack/goblin-scout@1', 'Goblin scout', 'goblin-scout'), ...box },
  asset('t1:example-pack/goblin-brute@1', 'Goblin brute', 'goblin-brute'),
  asset('t1:example-pack/goblin-chief@1', 'Goblin chief', 'goblin-chief'),
  asset('t1:example-pack/orc@1', 'Orc', 'goblin-chief'),
  asset('t1:example-pack/unshipped-ogre@1', 'Ogre', 'goblin-brute'),
  asset('t1:other-pack/dragon@1', 'Dragon', 'goblin-scout'),
];
/** What the game's lock says one of its own files was made from. The catalogue does not know the file. */
const originals = { 't3:game/model/orc': ['t1:example-pack/goblin-brute@1'] };
/** Every other-pack asset is outside the game's scope, also this one that was approved before the scope was set. */
const approved = ['t1:example-pack/orc@1', 't1:example-pack/unshipped-ogre@1', 't1:other-pack/dragon@1'];

async function bundled() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../fixtures/arena-game.ts', import.meta.url))],
    ...{ bundle: true, format: 'esm', platform: 'browser', write: false, define: { __GM_BUILD__: '"test"' } },
  });
  return Buffer.from(result.outputFiles[0]!.contents);
}
let bundle: Promise<Buffer> | undefined;

const fileOf = (route: Route) => new URL(route.request().url()).pathname.split('/').at(-1)!;

type Build = {
  drawsHeld?: boolean;
  drawsRings?: 'yes' | 'no' | 'fails';
  rewinds?: boolean;
  asksForMenu?: boolean;
  light?: unknown;
};

async function routes(
  page: Page,
  { drawsHeld = false, drawsRings, rewinds = false, asksForMenu = false, light }: Build,
) {
  bundle ??= bundled();
  const file = (type: string) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
  });
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      ...file('text/html'),
      body: `<html><body><div id="canvas"></div><script>window.__drawsHeld=${drawsHeld};window.__drawsRings=${JSON.stringify(drawsRings)};window.__rewinds=${rewinds};window.__asksForMenu=${asksForMenu};window.__light=${JSON.stringify(light)}</script><script type="module" src="./arena-game.js"></script></body></html>`,
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/arena-game.js', async (route) =>
    route.fulfill({ ...file('text/javascript'), body: await bundle }),
  );
  await page.route('**/api/v1/games/game/assets/allowlist', (route) =>
    route.fulfill({ json: { assets: approved.map((id) => ({ id })), packRules: { packs: [], excluded: [] } } }),
  );
  await page.route('**/api/v1/games/game/editor/originals', (route) => route.fulfill({ json: { originals } }));
  /* The pictures the build ships of its own monsters. */
  await page.route('**/api/v1/artifacts/media/d/game/*/media/editor/goblin-*.png', (route) =>
    route.fulfill({ contentType: 'image/png', body: boardAsset(`assets/ev2/${fileOf(route)}`) }),
  );
  await page.route('**/api/v1/games/game/assets/scope', (route) =>
    route.fulfill({ json: { resolved: { packs: ['example-pack'], only: [], excluded: [] } } }),
  );
  /* As the catalogue answers: it knows what it is asked to allow, and nothing of the game's scope. */
  await page.route('**/api/catalog/browser', (route) => {
    const {
      q = '',
      packs,
      allowed,
    } = route.request().postDataJSON() as {
      q?: string;
      packs?: string[];
      allowed?: { ids: string[] };
    };
    const assets = catalogue.filter(
      ({ id, title, pack }) =>
        title.toLowerCase().includes(q.toLowerCase()) &&
        (packs?.includes(pack.id) ?? true) &&
        (allowed?.ids.includes(id) ?? true),
    );
    return route.fulfill({ json: { trail: [], categories: [], packs: {}, assets, nextCursor: null } });
  });
  await page.route('**/api/catalog/assets/*', (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);
    return route.fulfill({ json: catalogue.find((entry) => entry.id === id) });
  });
  await page.route('**/api/catalog/assets?*', (route) =>
    route.fulfill({ json: { assets: [idle], facets: {}, nextCursor: null } }),
  );
  await page.route('**/api/catalog/media/*.glb', (route) =>
    route.fulfill({ contentType: 'model/gltf-binary', body: boxGlb({ idle: true }) }),
  );
  await page.route('**/api/catalog/media/*.png', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: boardAsset(`assets/ev2/${fileOf(route)}`),
    }),
  );
}

/** The arena game in the editor, with its cards. */
export const openArena = (
  page: Page,
  manifest: Record<string, unknown> = {},
  build: Build = {},
  more?: (page: Page) => Promise<void>,
) =>
  openShell(page, 'Goblin Cellar', {
    manifest: { capabilities: ['live-edit'], ...manifest },
    async routes(opened) {
      await routes(opened, build);
      await more?.(opened);
    },
  });
/** What the game itself has in its arena, and how far the creator's own run is. */
export const arenaGame = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __arenaGame(): ArenaGameState }).__arenaGame());
export const card = (page: Page, name: string) => page.locator('.ev .tiles').getByRole('button', { name, exact: true });
export const mode = (page: Page, name: 'Play' | 'Edit') =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });

/**
 * Where to point with a card, so that it goes to this spot. A finger holds the card by its middle, below the spot
 * (V2PlaceDrag), and further below it on a map scene (V2SceneCrypt).
 */
export function pointAt({ x, y }: Point, touch: boolean, on: 'game' | 'map' = 'game'): Point {
  if (!touch) return { x, y };
  return on === 'map' ? { x: x + 17, y: y + 83 } : { x: x + 19, y: y + 40 };
}

export async function middle(locator: Locator): Promise<Point> {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** The middle of a cell of the arena, on the page. On the phone the drawer covers the rows from the fifth on. */
export async function cell(page: Page, column: number, row: number): Promise<Point> {
  const { x, y, width, height } = (await page.locator('.game-frame iframe').boundingBox())!;
  return { x: x + ((column + 0.5) / COLUMNS) * width, y: y + ((row + 0.5) / ROWS) * height };
}
export const tool = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Tools' }).getByRole('button', { name, exact: true });
/** Presses a tool, unless it is chosen already: a second press on Select selects several. */
export async function choose(page: Page, name: string): Promise<void> {
  const folded = page.getByRole('button', { name: /tool, show the tools$/ });
  if (await folded.isVisible()) await folded.click();
  if ((await tool(page, name).getAttribute('aria-pressed')) !== 'true') await tool(page, name).click();
}

/** Opens the catalogue from the left bar. */
export async function openCatalogue(page: Page): Promise<void> {
  const folded = page.getByRole('button', { name: /tool, show the tools$/ });
  if (await folded.isVisible()) await folded.click();
  await tool(page, 'Catalogue').click();
}

/** A real finger, which stays with what it came down on. */
export async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  return {
    down: (at: Point) => touch('touchStart', at),
    move: (at: Point) => touch('touchMove', at),
    up: () => touch('touchEnd'),
  };
}

/** The creator's finger, or the mouse. */
export async function creator(page: Page, touch: boolean) {
  const { mouse } = page;
  const hand = touch
    ? await finger(page)
    : {
        async down({ x, y }: Point) {
          await mouse.move(x, y);
          await mouse.down();
        },
        move: ({ x, y }: Point) => mouse.move(x, y, { steps: 4 }),
        up: () => mouse.up(),
      };
  return {
    ...hand,
    async tap(at: Point) {
      await hand.down(at);
      await hand.up();
    },
    async drag(from: Point, to: Point) {
      await hand.down(from);
      await hand.move(to);
      await hand.up();
    },
  };
}
