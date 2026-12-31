import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { DesignDoc } from '@ogm/contracts/browser';
import { HOST_BUTTONS, type HostButton } from '@ogm/contracts/input';
import { webkit, type Page } from 'playwright';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { waitForGameShown } from '../app-capture/game-shown.js';
import { gameFrame, openShell } from '../app-capture/open-shell.js';
import { launch, launchWebkit } from '../src/browser.js';
import { INPUT_CHECK_RESULT, type InputResult } from '../src/qa/input-check.js';
import { exposeStandardPad } from '../src/qa/standard-pad.js';
import { serveStatic } from '../src/server.js';
import type { MenuPadGame } from './menu-pad-game.js';
import { MENU_PAD_INPUTS } from './menu-pad-inputs.js';
import { bundleFixture } from './shim-frame-fixture.js';

const exec = promisify(execFile);
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const web = at('../dist/app-capture/web/');
const bridgeGame = at('../../../apps/web/e2e/fixtures/bridge-game/');
// eslint-disable-next-line no-restricted-properties -- browser test harness reads its own GL switch
const software = process.env.GM_VERIFY_SOFTWARE_GL === '1';
/** CI has no WebKit in this job, so its cases run only where it is installed. */
const hasWebkit = existsSync(webkit.executablePath());

const root = mkdtempSync(join(tmpdir(), 'gm-menu-pad-'));
const dist = join(root, 'game');
let server: Awaited<ReturnType<typeof serveStatic>>;
beforeAll(async () => {
  cpSync(bridgeGame, dist, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(
    join(dist, 'manifest.json'),
    JSON.stringify({
      ...manifest,
      start: { tap: 'Play', then: 'Knight', pad: 'south>south' },
      controlBindings: { Enter: 'confirm', ArrowRight: 'move.right' },
      inputs: MENU_PAD_INPUTS,
    }),
  );
  await bundleFixture(at('./menu-pad-game.ts'), join(dist, 'game.js'));
  writeFileSync(
    join(dist, 'index.html'),
    '<!doctype html><html><head><meta charset="utf-8" /></head><body><script type="module" src="game.js"></script></body></html>',
  );
  server = await serveStatic(web);
});
afterAll(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

type Push = { buttons?: HostButton[]; axes?: number[]; ms?: number };

async function push(page: Page, topOnly: boolean, { buttons = [], axes = [], ms = 120 }: Push): Promise<void> {
  const show = (state: { buttons: number[]; axes: number[] }) =>
    Promise.all(page.frames().map((frame) => frame.evaluate(exposeStandardPad, { ...state, topOnly })));
  await show({ buttons: buttons.map((name) => HOST_BUTTONS.indexOf(name)), axes });
  await page.waitForTimeout(ms);
  await show({ buttons: [], axes: [] });
  await page.waitForTimeout(150);
}

/** Every press with where it has to lead. A press that acts twice goes one screen or one item too far. */
const WAY: [Push, { screen: string; focused?: string }][] = [
  [{ buttons: ['down'] }, { screen: 'title', focused: 'Records' }],
  [{ axes: [0, -1] }, { screen: 'title', focused: 'Play' }],
  [{ axes: [0, 1] }, { screen: 'title', focused: 'Records' }],
  [{ buttons: ['south'] }, { screen: 'records', focused: 'Newest' }],
  [{ buttons: ['down'] }, { screen: 'records', focused: 'Oldest' }],
  [
    { buttons: ['south'], ms: 900 },
    { screen: 'records', focused: 'Oldest' },
  ],
  [{ buttons: ['east'] }, { screen: 'title', focused: 'Play' }],
  [
    { buttons: ['south'], ms: 250 },
    { screen: 'hero', focused: 'Knight' },
  ],
  [{ axes: [0, 1] }, { screen: 'hero', focused: 'Mage' }],
  [
    { buttons: ['east'], ms: 900 },
    { screen: 'title', focused: 'Play' },
  ],
  [
    { buttons: ['south'], ms: 900 },
    { screen: 'hero', focused: 'Knight' },
  ],
  [{ buttons: ['south'] }, { screen: 'play' }],
];

const engines = hasWebkit ? (['chromium', 'webkit'] as const) : (['chromium'] as const);
it.each(
  engines.flatMap((engine) => [
    { engine, pad: 'on the app page only', topOnly: true },
    { engine, pad: 'in every frame', topOnly: false },
  ]),
)(
  'plays the menus of the SDK in the app, each press once, with the pad $pad ($engine)',
  async ({ engine, topOnly }) => {
    const browser = await (engine === 'webkit' ? launchWebkit() : launch(software, true));
    try {
      const { page } = await openShell(browser, {
        game: { dist },
        server,
        web,
        design: JSON.parse(readFileSync(join(dist, 'design/design.json'), 'utf8')) as DesignDoc,
        title: 'Menu pad',
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        desktop: true,
        onPage: (opened) => opened.addInitScript(exposeStandardPad, { buttons: [], axes: [], topOnly }),
      });
      await waitForGameShown(page, 30_000);
      const game = <T>(read: (game: MenuPadGame) => T) =>
        gameFrame(page)!.evaluate(`(${read.toString()})(window.__menuPadGame)`) as Promise<T>;
      /* As a player does: a click in the picture gives the game's frame the focus. */
      const box = (await page.locator('.game-frame iframe').boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      expect(await game(({ state }) => state())).toEqual({ screen: 'title', focused: 'Play' });
      const walked = [];
      for (const [press] of WAY) {
        await push(page, topOnly, press);
        walked.push(await game(({ state }) => state()));
      }
      expect(walked).toEqual(WAY.map(([, leads]) => leads));
      expect(await game(({ log }) => log)).toEqual(['Records', 'Oldest', 'back', 'Play', 'back', 'Play', 'Knight']);
    } finally {
      await browser.close();
    }
  },
  120_000,
);

it.concurrent.each(['controller', 'controller-top'])(
  'passes the case "%s" of the input check',
  async (way) => {
    const out = join(root, way);
    await exec(process.execPath, [
      at('../dist/app-capture/input-check.js'),
      out,
      JSON.stringify({ dist, software, only: [way], reachMs: 10_000 }),
    ]);
    const results = JSON.parse(readFileSync(join(out, INPUT_CHECK_RESULT), 'utf8')) as InputResult[];
    expect(results.at(-1)).toMatchObject({ id: way, verdict: 'pass' });
  },
  600_000,
);
