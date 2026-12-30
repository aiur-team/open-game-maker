import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';

import { frameFiles } from '../../../services/games-host/src/frame-files';
import { card, choose, creator, middle, mode, type Point } from './support/editor-arena';
import { expectForFinger, expectPlayControlsFree, PHONE } from './support/editor-finger';
import { openShell } from './support/editor-shell';
import { buildId } from './support/mock-game-api';

/* Issue 4433: a game as `gm new` makes it opens in the new editor, and every category of it works. */

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const built = new Map<string, string>();
test.afterAll(() => built.forEach((directory) => rmSync(directory, { recursive: true, force: true })));

/** Builds the template as `gm build` does, as a draft, and answers with the folder. */
async function template(name: string) {
  const outDir = built.get(name) ?? mkdtempSync(join(tmpdir(), `${name}-`));
  if (!built.has(name)) {
    const root = fileURLToPath(new URL(`../../../templates/${name}/`, import.meta.url));
    await build({ root, base: './', mode: 'draft', logLevel: 'silent', build: { outDir, emptyOutDir: true } });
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
        route.fulfill({ json: { rev: 4, buildId, doc, overrides: [], released: true, live: null } }),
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
    const ring = page.locator('.ev-canvas .selring');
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

    /* Only the 3D one can start its player at a spot so far. */
    await category(page, 'Level').click();
    await choose(page, 'Edit');
    await expect(button('Play from here')).toHaveCount(name === 'game-3d' ? 1 : 0);
    if (name !== 'game-3d') return;
    await button('Play from here').click();
    /* The game reaches down behind the panel, so the free corner over it. */
    await hand.tap(await stage(page, 0.05, 0.66));
    await expect(page.locator('.ogm-glass-toast')).toHaveText('Outside the level');
    await hand.tap(await stage(page, 0.62, 0.42));
    await expect(button('Pause')).toBeVisible();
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
    await expect(page.locator('.ev-canvas .selring')).toHaveCount(1);

    await mode(page, 'Play').tap();
    const button = (label: string) => page.getByRole('button', { name: label, exact: true });
    await expectForFinger(button('Pause'), button('Play settings'));
    await expectPlayControlsFree(page);
    await button('Play settings').tap();
    await expect(page.getByRole('slider', { name: 'Jump height', exact: true })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Enemies still' })).toBeVisible();

    if (name !== 'game-3d') return;
    await button('Fold the play settings').tap();
    await mode(page, 'Edit').tap();
    await category(page, 'Level').tap();
    await choose(page, 'Edit');
    await expectForFinger(button('Play from here'));
    await button('Play from here').tap();
    await hand.tap(await stage(page, 0.62, 0.42));
    await expect(button('Pause')).toBeVisible();
    await expectPlayControlsFree(page);
  });

test('a new game-multiplayer opens with play and chat', async ({ page }) => {
  await openTemplate(page, 'game-multiplayer');
  await expect(page.getByRole('navigation', { name: 'Categories' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Ask for a change' })).toBeVisible();
});
