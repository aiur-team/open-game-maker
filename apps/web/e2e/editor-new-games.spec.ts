import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';

import type { SceneDoc } from '@ogm/contracts';

import { cleanupSceneRoots } from '../../../services/api/test/scenes-fixture';
import { frameFiles } from '../../../services/games-host/src/frame-files';
import { card, choose, creator, middle, mode, type Point } from './support/editor-arena';
import { expectForFinger, expectPlayControlsFree, PHONE } from './support/editor-finger';
import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';
import { routeScenes } from './support/scene-editor';
import { gameFrame } from './support/visibility';

/* Issue 4433: a game as `gm new` makes it opens in the new editor, and every category of it works. */

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
};
const built = new Map<string, string>();
test.afterAll(cleanupSceneRoots);
test.afterAll(() => built.forEach((directory) => rmSync(directory, { recursive: true, force: true })));

/** Builds the template as `gm build` does, as a draft, and answers with the folder. */
async function template(name: string) {
  const outDir = built.get(name) ?? mkdtempSync(join(tmpdir(), `${name}-`));
  if (!built.has(name)) {
    const root = fileURLToPath(new URL(`../../../templates/${name}/`, import.meta.url));
    await build({
      root,
      base: './',
      mode: 'draft',
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });
    built.set(name, outDir);
  }
  return outDir;
}

async function openTemplate(page: Page, name: string) {
  const directory = await template(name);
  const read = (file: string) => JSON.parse(readFileSync(join(directory, file), 'utf8')) as Record<string, unknown>;
  const doc = read('design/design.json');
  /* The build's files, and over them what the games host makes of its texts and adds of its own. */
  const files = new Map(
    readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [relative(directory, path), readFileSync(path)]),
  );
  const texts = new Map([...files].filter(([path]) => /\.(?:html|js|css)$/u.test(path)));
  for (const { path, bytes } of frameFiles('game', buildId, texts)) files.set(path, bytes);
  return openShell(page, 'Goblin Cellar', {
    async routes(opened) {
      /* As a player meets it: no early look at places in progress. The game's own frame has no storage. */
      await opened.addInitScript(() => void (window === top && localStorage.removeItem('ogm.editor.shell')));
      await opened.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
        route.fulfill({ json: { rev: 4, buildId, doc } }),
      );
      await opened.route('**/api/v1/games/game/branches/main/editor/baseline', (route) =>
        route.fulfill({
          json: {
            rev: 4,
            buildId,
            doc,
            overrides: [],
            released: true,
            live: null,
          },
        }),
      );
      await opened.route(`**/api/v1/artifacts/bytes/game/${buildId}/**`, (route) => {
        const { pathname, search } = new URL(route.request().url());
        const name = pathname.split(`/${buildId}/`)[1]!;
        const body = files.get(name + search) ?? files.get(name);
        return body
          ? route.fulfill({
              contentType: 'application/octet-stream',
              headers: {
                'x-ogm-asset-content-type': TYPES[extname(name)] ?? 'application/octet-stream',
                'x-ogm-transformed-integrity': 'identity',
              },
              body,
            })
          : route.fulfill({ status: 404 });
      });
    },
  });
}

/** What is selected: the 3D template draws its ring on its own ground (#5174), the editor keeps the handles here. */
const selected = (page: Page) => page.locator('.ev-canvas .ent:has(.hdl.move)');
const category = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name, exact: true });
/** A point of the stage, in parts of its size. */
const stage = async (page: Page, x: number, y: number): Promise<Point> => {
  const box = (await page.locator('iframe').first().boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
};

for (const name of ['game-2d', 'game-3d'])
  test(`a new ${name} opens with categories that work`, async ({ page }, { project }) => {
    await openTemplate(page, name);
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });

    for (const label of ['Level', 'Arena', 'Feel', 'Sound']) await expect(category(page, label)).toBeVisible();
    /* The design is read by now, or the first change would wait for it. */
    await category(page, 'Feel').click();
    const jump = page.getByRole('slider', { name: 'Jump height', exact: true });
    const usual = await jump.inputValue();
    await jump.focus();
    await page.keyboard.press('ArrowRight');
    await expect(jump).not.toHaveValue(usual);
    await button('Undo').click();
    await expect(jump).toHaveValue(usual);

    await category(page, 'Sound').click();
    await expect(page.getByText('Silent')).toBeVisible();

    await category(page, 'Arena').click();
    const hand = await creator(page, project.name === 'phone');
    await card(page, 'Walker').click();
    await hand.tap(await stage(page, 0.62, 0.42));
    const ring = selected(page);
    await expect(ring).toHaveCount(1);
    await expect(page.getByText('Could not load game assets')).toHaveCount(0);

    /* The placed walker is where its ring is: it is found there again. */
    const at = await middle(ring);
    /* A slow game draws it a moment later than the button is pressed. */
    const find = () =>
      expect(async () => {
        await hand.tap(at);
        await expect(ring).toHaveCount(1, { timeout: 1000 });
      }).toPass({ timeout: 20_000 });
    await button('Undo').click();
    await expect(ring).toHaveCount(0);
    await button('Redo').click();
    await choose(page, 'Select');
    await find();

    await mode(page, 'Play').click();
    await expect(button('Pause')).toBeVisible();
    await mode(page, 'Edit').click();
    await category(page, 'Arena').click();
    await find();
  });

/* Issue 3695: Hand moves the game's own camera, so the whole level can be reached and worked on. */
for (const name of ['game-2d', 'game-3d'])
  test(`Hand reaches a part of a new ${name} beside the first screen, and a thing there can be worked on`, async ({
    page,
  }, { project }) => {
    await openTemplate(page, name);
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    const touch = project.name === 'phone';
    const hand = await creator(page, touch);
    const pull = async (from: Point, to: Point) => {
      await hand.down(from);
      await hand.move(to);
      /* Still before it is let go: Chrome takes the tap after a flick for the end of the flick. */
      await page.waitForTimeout(200);
      await hand.move(to);
      await hand.up();
    };
    const ring = selected(page);
    const ringAt = ({ x, y }: Point) =>
      expect
        .poll(async () => {
          const box = await ring.boundingBox();
          return box ? Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y) : Infinity;
        })
        .toBeLessThan(12);
    await category(page, 'Arena').click();

    /* On a desktop all of the 3D room is on the first screen. */
    await choose(page, 'Hand');
    for (let pulls = name === 'game-3d' && !touch ? 1 : 2; pulls > 0; pulls--)
      await pull(await stage(page, 0.6, 0.35), await stage(page, 0.3, 0.35));
    await expect(page.locator('.game-frame')).toHaveCSS('transform', 'none');
    await card(page, 'Walker').click();
    await hand.tap(await stage(page, 0.4, 0.5));
    await expect(ring).toHaveCount(1);

    /* The thing stays under the finger that pulls the level, and is found there. */
    const placed = await middle(ring);
    const pulled = { x: placed.x + 40, y: placed.y - 30 };
    await choose(page, 'Hand');
    await pull(placed, pulled);
    await choose(page, 'Select');
    await expect(async () => {
      await hand.tap(pulled);
      await ringAt(pulled);
    }).toPass({ timeout: 20_000 });

    await pull(pulled, { x: pulled.x - 50, y: pulled.y });
    await ringAt({ x: pulled.x - 50, y: pulled.y });
    await button('Undo').click();
    await ringAt(pulled);

    /* So it does under the mouse that zooms. */
    if (!touch) {
      await page.mouse.move(pulled.x, pulled.y);
      await page.mouse.wheel(0, 300);
      await ringAt(pulled);
    }

    await mode(page, 'Play').click();
    await expect(button('Pause')).toBeVisible();
  });

test('a new 3D game has a place to walk in from a shape and a name, and its opening leads out (#5114)', async ({
  page,
}) => {
  await openTemplate(page, 'game-3d');
  await routeScenes(page, []);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  /** How far to the right of the middle the player is, as the game itself says. */
  const across = async () => {
    const text = await gameFrame(page)
      ?.evaluate(() => (window as Window & { render_game_to_text?(): string }).render_game_to_text?.())
      .catch(() => undefined);
    const { state } = JSON.parse(text ?? '{}') as {
      state?: { players: Record<string, { position: number[] }> };
    };
    return state?.players.player_0?.position[0] ?? NaN;
  };

  await category(page, 'Map').click();
  await button('Places').click();
  await button('New scene').click();
  await button('Hall').click();
  const map = page.locator('canvas[aria-label="Map"]');
  await expect(map).toHaveAttribute('data-view', /./u);
  await page.getByRole('textbox', { name: 'Scene name' }).fill('Long hall');
  await page.keyboard.press('Enter');
  await expect(page.locator('.map-reason')).toBeEmpty();
  /* The map has the walls in the colour that the game gives them, and not as blocks it knows nothing of. */
  const walls = () =>
    map.evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let at = 0; at < data.length; at += 4)
        if (data[at] === 0x89 && data[at + 1] === 0x92 && data[at + 2] === 0x9a) count++;
      return count;
    });
  await expect.poll(walls).toBeGreaterThan(100);

  await button('Try it').click();
  await expect(button('Pause')).toBeVisible();
  /* Eleven cells in the middle of sixteen: it starts at the left end. */
  await expect.poll(across).toBeCloseTo(-6, 0);
  await gameFrame(page)!.locator('canvas').first().click();
  /* The camera looks from a corner, so right alone goes along the back wall to its end, and down from there to the
     opening. Both keys at once would need the same moment, or the player ends at a pillar. */
  await page.keyboard.down('KeyD');
  await expect.poll(across, { timeout: 60_000 }).toBeGreaterThan(4);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyS');
  await expect.poll(across, { timeout: 60_000 }).toBeGreaterThan(7);
  await page.keyboard.up('KeyS');

  await mode(page, 'Edit').click();
  await expect(map).toBeVisible();
});

test('a new 2D game has a level of its own from New scene, and its platform is there after a reload (#5392)', async ({
  page,
}, { project }) => {
  await openTemplate(page, 'game-2d');
  const request = await routeScenes(page, []);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const pieces = async () => {
    const { body } = await request('GET', '/editor/scenes/scene-1');
    const { doc } = JSON.parse(body) as { doc?: SceneDoc };
    return Object.values(doc?.objects ?? {}).map(({ asset, pose }) => [asset, pose.x, pose.y]);
  };
  const map = page.locator('canvas[aria-label="Map"]');
  /** The middle of a cell of the map, which is seen from the side as the level is: a higher one is further up. */
  const cell = async (x: number, y: number): Promise<Point> => {
    await expect(map).toHaveAttribute('data-view', /./u);
    const [scale, left, top] = (await map.getAttribute('data-view'))!.split(' ').map(Number) as [
      number,
      number,
      number,
    ];
    const box = (await map.boundingBox())!;
    return {
      x: box.x + left + (x + 0.5) * 64 * scale,
      y: box.y + top + (y + 0.5) * 64 * scale,
    };
  };
  const drafts = page.getByRole('region', { name: 'Draft scenes' });

  await category(page, 'Map').click();
  await button('New scene').click();
  await page.getByRole('textbox', { name: 'Scene name' }).fill('High road');
  await page.keyboard.press('Enter');
  await expect(drafts.getByRole('button', { name: /^High road/u })).toBeVisible();
  expect(await pieces(), 'it starts empty').toEqual([]);

  await button('Pieces').click();
  const hand = await creator(page, project.name === 'phone');
  await card(page, 'Platform').click();
  await hand.tap(await cell(7, 8));
  await button('Save').click();
  await expect(button('Saved')).toBeVisible();
  expect(await pieces()).toEqual([['item:platform', 7, 8]]);
  await expect(button('Rotate'), 'the game has no turned platforms').toHaveCount(0);

  await page.reload();
  await category(page, 'Map').click();
  await expect(drafts.getByRole('button', { name: /^High road/u })).toHaveAttribute('aria-current', 'true');
  /* The colour the game gives its platforms, in the middle of that cell and not of the one above. */
  const colour = async (x: number, y: number) => {
    const at = await cell(x, y);
    return map.evaluate((canvas: HTMLCanvasElement, at) => {
      const box = canvas.getBoundingClientRect();
      const ratio = canvas.width / box.width;
      const context = canvas.getContext('2d')!;
      return [...context.getImageData((at.x - box.x) * ratio, (at.y - box.y) * ratio, 1, 1).data.slice(0, 3)];
    }, at);
  };
  await expect.poll(() => colour(7, 8)).toEqual([0x72, 0x7c, 0x91]);
  expect(await colour(7, 7)).not.toEqual([0x72, 0x7c, 0x91]);

  await button('Try it').click();
  await expect(button('Pause')).toBeVisible();
  /** The game starts over between the two levels, and has none for a moment. */
  const place = async () => {
    const read = () => (window as Window & { render_game_to_text?(): string }).render_game_to_text?.();
    const text = await gameFrame(page)
      ?.evaluate(read)
      .catch(() => undefined);
    return text ? (JSON.parse(text) as { state: { place?: string } }).state.place : 'starting';
  };
  await expect.poll(place).toBe('scene-1');
  await mode(page, 'Edit').click();
  await expect(map).toBeVisible();

  /* Level is the game's own level: that one is seen and changed there, and Map brings the drawn one back. */
  await category(page, 'Level').click();
  await expect(map).toHaveCount(0);
  await expect.poll(place).toBeUndefined();
  await expect(category(page, 'Level')).toHaveAttribute('aria-pressed', 'true');
  await card(page, 'Platform').click();
  await hand.tap(await stage(page, 0.5, 0.42));
  await expect(selected(page)).toHaveCount(1);
  expect(await pieces(), 'the drawn level stays as it is').toEqual([['item:platform', 7, 8]]);
  await category(page, 'Map').click();
  await expect(drafts.getByRole('button', { name: /^High road/u })).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => colour(7, 8)).toEqual([0x72, 0x7c, 0x91]);
  await expect.poll(place).toBe('scene-1');
});

test('a wall goes into the room the player stands in, and Play goes on in it (#5148)', async ({ page }, {
  project,
}) => {
  await openTemplate(page, 'game-3d');
  const request = await routeScenes(page, []);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const game = () =>
    gameFrame(page)!.evaluate(() => {
      const text = (window as Window & { render_game_to_text?(): string }).render_game_to_text?.();
      const { state } = JSON.parse(text!) as {
        state: { players: Record<string, { position: number[] }> };
      };
      return {
        started: performance.timeOrigin,
        at: state.players.player_0!.position,
      };
    });

  await category(page, 'Map').click();
  await expect(card(page, 'Wall')).toBeVisible();
  const before = await game();
  const hand = await creator(page, project.name === 'phone');
  const ring = page.locator('.ev-canvas .ent:has(.hdl.move)');
  await card(page, 'Wall').click();
  await hand.tap(await stage(page, 0.56, 0.36));
  await expect(ring).toHaveCount(1);

  const from = await middle(ring);
  const to = { x: from.x - 60, y: from.y + 10 };
  await choose(page, 'Select');
  await hand.drag(from, to);
  await expect.poll(async () => Math.abs((await middle(ring)).x - to.x)).toBeLessThan(30);
  await button('Undo').click();
  await expect(button('Redo')).toBeEnabled();
  await button('Redo').click();
  /* A copy, which is selected then, and gone again. */
  await page.keyboard.press('ControlOrMeta+d');
  await page.keyboard.press('Delete');
  await expect(ring).toHaveCount(0);

  await mode(page, 'Play').click();
  await expect(button('Pause')).toBeVisible();
  expect(await game()).toEqual(before);
  /* The wall moved and its floor did not, and the copy is gone. */
  const saved = async () => {
    const { body } = await request('GET', '/editor/scenes/scene-1');
    const { doc } = JSON.parse(body) as { doc?: SceneDoc };
    return Object.entries(doc?.objects ?? {}).map(([id, { asset, pose }]) => ({
      id,
      asset,
      ...pose,
    }));
  };
  await expect.poll(async () => (await saved()).filter(({ asset }) => asset === 'item:wall')).toHaveLength(1);
  const room = await saved();
  expect(room.filter(({ id, asset, x, y }) => asset === 'item:floor' && id === `floor-${x}-${y}`)).toHaveLength(
    13 * 13,
  );
  await mode(page, 'Edit').click();
  await button('Places').click();
  await expect(page.getByRole('button', { name: /from the pool$/u })).toHaveCount(1);
});

for (const name of ['game-2d', 'game-3d'])
  test(`a finger works a new ${name} on a phone, and the play buttons stay free`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'a touch screen');
    await page.setViewportSize(PHONE);
    await openTemplate(page, name);
    await category(page, 'Arena').tap();
    await expectForFinger(card(page, 'Walker'));
    await card(page, 'Walker').tap();
    const hand = await creator(page, true);
    await hand.tap(await stage(page, 0.62, 0.42));
    await expect(selected(page)).toHaveCount(1);

    await mode(page, 'Play').tap();
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    await expectForFinger(button('Pause'), button('Play settings'));
    await expectPlayControlsFree(page);
    await button('Play settings').tap();
    await expect(page.getByRole('slider', { name: 'Jump height', exact: true })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Enemies still' })).toBeVisible();
  });

test('a new game-multiplayer opens with play and chat', async ({ page }) => {
  await openTemplate(page, 'game-multiplayer');
  await expect(page.getByRole('navigation', { name: 'Categories' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Ask for a change' })).toBeVisible();
});
