import { fileURLToPath } from 'node:url';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';

import type { ArenaGameState } from './fixtures/arena-game';
import { boxGlb } from './fixtures/glb.mjs';
import { boardAsset, openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

type Point = { x: number; y: number };

/* Cards go from the drawer into the arena of a real SDK game (#3016): 8 by 16 cells inside walls, one thing to a cell. */
const COLUMNS = 8;
const ROWS = 16;
/** A finger holds a card by its middle, 39 pixels under the spot it is for. */
const UNDER = 39;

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
/** Every other-pack asset is outside the game's scope, also this one that was approved before the scope was set. */
const approved = ['t1:example-pack/orc@1', 't1:example-pack/unshipped-ogre@1', 't1:other-pack/dragon@1'];

// Each test loads the shell and an SDK game.
test.describe.configure({ timeout: 180_000 });

let bundle: Buffer;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./fixtures/arena-game.ts', import.meta.url))],
    ...{ bundle: true, format: 'esm', platform: 'browser', write: false, define: { __GM_BUILD__: '"test"' } },
  });
  bundle = Buffer.from(result.outputFiles[0]!.contents);
});

async function routes(page: Page) {
  const file = (type: string) => ({
    contentType: 'application/octet-stream',
    headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
  });
  await page.route('**/api/v1/artifacts/bytes/game/**/index.html*', (route) =>
    route.fulfill({
      ...file('text/html'),
      body: '<html><body><div id="canvas"></div><script type="module" src="./arena-game.js"></script></body></html>',
    }),
  );
  await page.route('**/api/v1/artifacts/bytes/game/**/arena-game.js', (route) =>
    route.fulfill({ ...file('text/javascript'), body: bundle }),
  );
  await page.route('**/api/v1/games/game/assets/allowlist', (route) =>
    route.fulfill({ json: { assets: approved.map((id) => ({ id })), packRules: { packs: [], excluded: [] } } }),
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
      body: boardAsset(`assets/ev2/${new URL(route.request().url()).pathname.split('/').at(-1)!}`),
    }),
  );
}

const open = (page: Page) => openShell(page, 'Goblin Cellar', { manifest: { capabilities: ['live-edit'] }, routes });
const game = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __arenaGame(): ArenaGameState }).__arenaGame());
const card = (page: Page, name: string) => page.locator('.ev .tiles').getByRole('button', { name, exact: true });
const mode = (page: Page, name: 'Play' | 'Edit') =>
  page.getByRole('group', { name: 'Mode' }).getByRole('button', { name, exact: true });
const ghost = (page: Page) => page.locator('.ev-canvas .gst');

async function middle(locator: Locator): Promise<Point> {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** The middle of a cell of the arena, on the page. On the phone the drawer covers the rows from the fifth on. */
async function cell(page: Page, column: number, row: number): Promise<Point> {
  const { x, y, width, height } = (await page.locator('.game-frame iframe').boundingBox())!;
  return { x: x + ((column + 0.5) / COLUMNS) * width, y: y + ((row + 0.5) / ROWS) * height };
}
/** A real finger, which stays with what it came down on. */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  return {
    down: (at: Point) => touch('touchStart', at),
    /** Points at a spot, from under it. */
    aim: ({ x, y }: Point) => touch('touchMove', { x, y: y + UNDER }),
    up: () => touch('touchEnd'),
  };
}

test('a long press carries a monster into the arena, where it plays and is reset', async ({ page }, { project }) => {
  test.skip(project.name !== 'phone', 'a mouse needs no long press');
  await open(page);
  await expect.poll(() => game(page)).toMatchObject({ arena: [], playing: false });

  const hand = await finger(page);
  await hand.down(await middle(card(page, 'Goblin Brute')));
  const held = page.locator('.ev .overlay .held');
  await expect(held).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hand', exact: true })).toBeHidden();
  await hand.aim(await cell(page, 3, 1));
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await hand.aim(await cell(page, 3, 4));
  await expect(ghost(page)).not.toHaveAttribute('data-refused', 'true');
  await hand.up();

  const brute = { enemy: 'brute', position: [3, 0, 4], data: { level: 3 } };
  await expect.poll(() => game(page)).toMatchObject({ arena: [brute] });
  const { id } = (await game(page)).arena![0]!;
  await expect.poll(async () => (await game(page)).selected).toEqual([id]);
  await expect(held).toHaveCount(0);
  await expect(card(page, 'Goblin Brute')).toHaveAttribute('aria-pressed', 'false');

  await mode(page, 'Play').tap();
  await expect.poll(async () => (await game(page)).arena?.[0]?.position[0]).toBeGreaterThan(4);
  await mode(page, 'Edit').tap();
  await expect.poll(() => game(page)).toMatchObject({ playing: false, arena: [{ ...brute, id }] });
});

test('a held model has nothing behind it, and idles', async ({ page }, { project }) => {
  test.skip(project.name === 'phone', 'the same canvas on both');
  await open(page);
  const from = await middle(card(page, 'Goblin Scout'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const spot = await cell(page, 3, 4);
  await page.mouse.move(spot.x, spot.y, { steps: 5 });
  const model = page.locator('.ev .overlay .held canvas');
  await expect(model).toBeVisible();
  /* How much of its canvas the model covers in the course of two seconds, and whether it ever has a corner. */
  const drawn = () =>
    model.evaluate(async (canvas: HTMLCanvasElement) => {
      const parts: number[] = [];
      let corner = 0;
      for (const end = performance.now() + 2000; performance.now() < end;) {
        const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        const alpha = data.filter((_, index) => index % 4 === 3);
        parts.push(alpha.filter(Boolean).length / alpha.length);
        corner = Math.max(corner, alpha[0]!);
        await new Promise(requestAnimationFrame);
      }
      return { most: Math.max(...parts), least: Math.min(...parts), corner };
    });
  await expect.poll(async () => (await drawn()).most).toBeGreaterThan(0.5);
  await expect.poll(async () => (await drawn()).least).toBeLessThan(0.3);
  expect((await drawn()).corner).toBe(0);
});

test('a refused spot places nothing', async ({ page }, { project }) => {
  await open(page);
  const layout = async () => (await game(page)).arena?.map(({ position }) => position);
  const click = async (at: Point) =>
    project.name === 'phone' ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y);
  const [wall, floor] = [await cell(page, 3, 1), await cell(page, 3, 4)];

  await card(page, 'Goblin Scout').click();
  await click(wall);
  await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
  await expect(card(page, 'Goblin Scout')).toHaveAttribute('aria-pressed', 'true');
  expect(await layout()).toEqual([]);
  await click(floor);
  await expect.poll(layout).toEqual([[3, 0, 4]]);

  /* That cell is taken now, and a card let go over a refused spot is not in hand any more. */
  const from = await middle(card(page, 'Goblin Scout'));
  if (project.name === 'phone') {
    const hand = await finger(page);
    await hand.down(from);
    await expect(page.locator('.ev .overlay .held')).toBeVisible();
    await hand.aim(floor);
    await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
    await hand.up();
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(floor.x, floor.y, { steps: 5 });
    await expect(ghost(page)).toHaveAttribute('data-refused', 'true');
    await page.mouse.up();
  }
  await expect(ghost(page)).toHaveCount(0);
  await expect(card(page, 'Goblin Scout')).toHaveAttribute('aria-pressed', 'false');
  expect(await layout()).toEqual([[3, 0, 4]]);
});

test('an asset outside the game’s scope never has a card, and one the build lacks says so', async ({ page }) => {
  await open(page);
  await expect(card(page, 'Orc')).toBeVisible();
  await expect(card(page, 'Dragon')).toHaveCount(0);

  await card(page, 'Ogre').click();
  const { x, y } = await cell(page, 3, 4);
  await page.mouse.click(x, y);
  await expect(page.locator('.ogm-glass-toast')).toHaveText('This build has no model for it.');
  expect(await game(page)).toMatchObject({ arena: [], selected: [] });

  await page.getByRole('button', { name: 'Search assets' }).click();
  await page.keyboard.type('dragon');
  await expect(page.getByText('No assets found.')).toBeVisible();
  await expect(card(page, 'Dragon')).toHaveCount(0);
});

test('Play goes on with the creator’s own run when nothing is in the arena', async ({ page }) => {
  await open(page);
  await expect.poll(() => game(page)).toMatchObject({ arena: [] });
  await mode(page, 'Play').click();
  await expect.poll(async () => (await game(page)).run).toBeGreaterThan(60);
  await mode(page, 'Edit').click();
  await expect.poll(() => game(page)).toMatchObject({ arena: [], playing: false });

  const run = async () => {
    const { arena, run } = await game(page);
    return arena ? undefined : run;
  };
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect.poll(run).toBeGreaterThan(60);
  const before = (await run())!;
  await page.getByRole('button', { name: 'Arena', exact: true }).click();
  await expect.poll(() => game(page)).toMatchObject({ arena: [] });
  await mode(page, 'Play').click();
  await expect.poll(run).toBeGreaterThan(before);
  expect(await run()).toBeLessThan(before + 600);
});
