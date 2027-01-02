import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

import { card, choose, creator, middle, mode, type Point } from '../../../apps/web/e2e/support/editor-arena';
import { openShell } from '../../../apps/web/e2e/support/editor-shell';
import { buildId } from '../../../apps/web/e2e/support/mock-game-api';
import { gameFrame } from '../../../apps/web/e2e/support/visibility';
import { expect, test, type Page } from '../../../apps/web/node_modules/@playwright/test/index.mjs';
import { frameFiles } from '../../../services/games-host/src/frame-files';

/*
 * Opens each build in the real editor and tries the same things in each. A control that does not work is written down,
 * not a failed test: the lists are what is compared. It writes editor-<build>.json beside the builds.
 */
const folder = process.env.OGM_PROOF_BUILDS!;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

/** As apps/web/e2e/editor-new-games.spec.ts opens a new game. */
async function open(page: Page, name: string) {
  const directory = join(folder, name);
  const doc = JSON.parse(readFileSync(join(directory, 'design/design.json'), 'utf8')) as Record<string, unknown>;
  const files = new Map(
    readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [relative(directory, path), readFileSync(path)] as const),
  );
  const texts = new Map([...files].filter(([path]) => /\.(?:html|js|css)$/u.test(path)));
  for (const { path, bytes } of frameFiles('game', buildId, texts)) files.set(path, bytes);
  await openShell(page, 'Goblin Cellar', {
    async routes(opened) {
      await opened.route(`**/api/v1/games/game/builds/${buildId}/design`, (route) =>
        route.fulfill({ json: { rev: 4, buildId, doc } }),
      );
      await opened.route('**/api/v1/games/game/branches/main/editor/baseline', (route) =>
        route.fulfill({ json: { rev: 4, buildId, doc, overrides: [], released: true, live: null } }),
      );
      /* The editor's own copy, which the test server would fill with another game's. Later changes go to that server. */
      await opened.route('**/api/v1/games/game/branches/main/design', (route) =>
        route.request().method() === 'GET' ? route.fulfill({ json: { rev: 4, buildId, doc } }) : route.fallback(),
      );
      await opened.route(`**/api/v1/artifacts/bytes/game/${buildId}/**`, (route) => {
        const { pathname, search } = new URL(route.request().url());
        const file = pathname.split(`/${buildId}/`)[1]!;
        const body = files.get(file + search) ?? files.get(file);
        if (!body) return route.fulfill({ status: 404 });
        const type = TYPES[extname(file)] ?? 'application/octet-stream';
        return route.fulfill({
          contentType: 'application/octet-stream',
          headers: { 'x-ogm-asset-content-type': type, 'x-ogm-transformed-integrity': 'identity' },
          body,
        });
      });
    },
  });
}

const near = (at: Point, to: Point, by = 20) => Math.hypot(at.x - to.x, at.y - to.y) < by;

for (const name of ['2d-draft', 'proof-draft', 'proof-as-3d-draft'])
  test(`what works in the editor: ${name}`, async ({ page }) => {
    test.setTimeout(600_000);
    await open(page, name);
    const found: Record<string, string> = {};
    const attempt = async (what: string, run: () => Promise<void>) => {
      try {
        await run();
        found[what] = 'works';
      } catch (error) {
        found[what] = `no: ${String(error).split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 300)}`;
        await page.screenshot({ path: join(folder, `editor-${name}-${Object.keys(found).length}.png`) });
      }
      console.log(name, what, found[what]);
    };
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    const category = (label: string) =>
      page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: label, exact: true });
    const ring = page.locator('.ev-canvas .ent:has(.hdl.move)');
    const one = () => expect(ring).toHaveCount(1, { timeout: 8000 });
    const hand = await creator(page, false);
    /** The picture of the game on the page: the canvas, without the bars beside it. */
    const spot = async (x: number, y: number): Promise<Point> => {
      const frame = (await page.locator('iframe').first().boundingBox())!;
      const canvas = await gameFrame(page)!.evaluate(() => {
        const { left, top, width, height } = document.querySelector('canvas')!.getBoundingClientRect();
        return { left: left / innerWidth, top: top / innerHeight, width: width / innerWidth, height: height / innerHeight };
      });
      return {
        x: frame.x + frame.width * (canvas.left + canvas.width * x),
        y: frame.y + frame.height * (canvas.top + canvas.height * y),
      };
    };
    const player = () =>
      gameFrame(page)!.evaluate(() => {
        const { state } = (window as never as { __gm: { renderGameToText(): { state: unknown } } }).__gm.renderGameToText();
        return (state as { players: { pos: { x: number; y: number } }[] }).players[0]!.pos;
      });

    await attempt('the categories Level, Arena, Feel and Sound', async () => {
      for (const label of ['Level', 'Arena', 'Feel', 'Sound']) await expect(category(label)).toBeVisible();
    });
    await attempt('change a setting, and undo it', async () => {
      await category('Feel').click();
      const jump = page.getByRole('slider', { name: 'Jump height', exact: true });
      const usual = await jump.inputValue();
      await jump.focus();
      await page.keyboard.press('ArrowRight');
      await expect(jump).not.toHaveValue(usual);
      await button('Undo').click();
      await expect(jump).toHaveValue(usual);
    });
    await attempt('change the width of the level, and undo it', async () => {
      await category('Level').click();
      await button('Settings').click();
      const width = page.getByRole('slider', { name: 'Width', exact: true });
      const usual = await width.inputValue();
      await width.focus();
      await page.keyboard.press('ArrowRight');
      await expect(width).not.toHaveValue(usual);
      await button('Undo').click();
      await expect(width).toHaveValue(usual);
    });
    const at = await spot(0.3, 0.3);
    await attempt('place a platform where the mouse points', async () => {
      await category('Level').click();
      await card(page, 'Platform').click();
      await hand.tap(at);
      await one();
      /* The ring stands on the top edge of the thing, and its box reaches some 50 pixels above it. */
      const placed = await middle(ring);
      if (!near(placed, at, 60)) throw new Error(`asked ${JSON.stringify(at)}, got ${JSON.stringify(placed)}`);
    });
    await attempt('select it with a click', async () => {
      await choose(page, 'Select');
      await hand.tap(await spot(0.9, 0.1));
      await expect(ring).toHaveCount(0, { timeout: 8000 });
      await hand.tap({ x: at.x, y: at.y + 8 });
      await one();
    });
    for (const [way, x, y] of [
      ['sideways', 90, 0],
      ['up', 0, -60],
    ] as const)
      await attempt(`drag it ${way}`, async () => {
        await one();
        const from = await middle(ring);
        const to = { x: from.x + x, y: from.y + y };
        await hand.drag(from, to);
        await expect.poll(async () => near(await middle(ring), to), { timeout: 8000 }).toBe(true);
      });
    await attempt('copy it, delete the copy, undo', async () => {
      await one();
      await page.keyboard.press('ControlOrMeta+d');
      await one();
      await page.keyboard.press('Delete');
      await expect(ring).toHaveCount(0, { timeout: 8000 });
      await button('Undo').click();
      await expect(button('Redo')).toBeEnabled();
    });
    await attempt("select the level's own platform", async () => {
      await choose(page, 'Select');
      await hand.tap(await spot(0.625, 0.69));
      await one();
    });
    await attempt('a handle to turn it', async () => {
      await one();
      await expect(page.locator('.ev-canvas .ent .hdl.turn')).toHaveCount(1, { timeout: 3000 });
    });
    await attempt('place an enemy in the arena, play, and find it again', async () => {
      await category('Arena').click();
      await card(page, 'Walker').click();
      await hand.tap(await spot(0.8, 0.85));
      await one();
      const walker = await middle(ring);
      await mode(page, 'Play').click();
      await expect(button('Pause')).toBeVisible();
      await mode(page, 'Edit').click();
      await category('Arena').click();
      await choose(page, 'Select');
      await expect(async () => {
        await hand.tap(walker);
        await expect(ring).toHaveCount(1, { timeout: 1000 });
      }).toPass({ timeout: 20_000 });
    });
    await page.screenshot({ path: join(folder, `editor-${name}.png`) });
    await attempt('walk and jump with the keys in Play', async () => {
      await category('Feel').click();
      await mode(page, 'Play').click();
      await expect(button('Pause')).toBeVisible();
      await gameFrame(page)!.locator('canvas').click();
      const from = await player();
      await page.keyboard.down('ArrowRight');
      await expect.poll(async () => (await player()).x, { timeout: 30_000 }).toBeGreaterThan(from.x + 60);
      await page.keyboard.up('ArrowRight');
      const ground = (await player()).y;
      await page.keyboard.down('Space');
      await expect.poll(async () => (await player()).y, { timeout: 15_000 }).toBeLessThan(ground - 20);
      await page.keyboard.up('Space');
    });
    await attempt('make a new, empty scene', async () => {
      await mode(page, 'Edit').click();
      await expect(button('New scene')).toBeVisible({ timeout: 3000 });
    });
    writeFileSync(join(folder, `editor-${name}.json`), `${JSON.stringify(found, null, 2)}\n`);
  });
