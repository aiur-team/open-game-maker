import { fileURLToPath } from 'node:url';

import { launch } from '@ogm/gm-verify';
import { build } from 'esbuild';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { changedShare, installPlayTrace } from '../src/qa-play-check.js';
import { ownControls } from '../src/qa-play-controls.js';
import { walkBackScreens } from '../src/qa-play-screens.js';
import { tapGameStep } from '../src/qa-tap-path.js';
import { reachTitle } from '../src/qa-title.js';

type Page = Parameters<typeof tapGameStep>[0];
type Setup = {
  /** The shell hands the game a save, as it does for a player who comes back; an imported game's save is bytes. */
  saved?: true | 'bytes';
  /** The game never asks for a name, asks even with a save, or asks in its own field or an imported game's. */
  asks?: 'never' | 'anyway' | 'field' | 'imported';
};

/* The real host, bridge, text entry and on-screen buttons around a small SDK game, in a frame that needs no server. */
const HOST = `
import { createGameFrame } from '@gm/host';
const { saved, game } = window.__setup;
const frame = createGameFrame({
  container: document.querySelector('.game-frame'),
  gameId: 'g1', buildId: 'b1', build: 'published', mode: 'play', playerIndex: 0, tier: 'mobile', capabilities: [],
  role: () => 'player',
  offlineDocument: (identity) =>
    '<!doctype html><body><p></p><script>window.__gmOfflineExport = ' + JSON.stringify(identity) + '; window.__setup = ' +
    JSON.stringify({ asks: window.__setup.asks }) + '</script><script type="module">' + game + '</script></body>',
  onReady: async () => {
    const data = saved === 'bytes' ? new TextEncoder().encode('OGMSAV01') : {};
    if (saved) await frame.restoreSave({ saveSchemaVersion: 1, data });
    window.__started = true;
  },
});
`;

/* Names four heroes: Confirm opens OGM's text entry with the offered name. A save continues instead. */
const GAME = `
import { boot } from '@gm/sdk/core';
import { z } from 'zod';
import { createTextInput } from '../sdk/src/shim-core/web/text-input.ts';
const { asks } = window.__setup;
const offered = ['Ada', 'Ben', 'Cleo', 'Dot'];
const names = [];
let continued = false;
let open = false;
const say = (text) => { document.querySelector('p').textContent = text; };
void boot({
  manifest: {
    id: 'names', sdk: '^1.0.0', title: 'Names',
    inputs: { actions: { confirm: 'button', a: 'button' }, controls: { gameplay: { layout: 'tap', buttons: [
      { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap' },
      { action: 'a', icon: 'action', label: 'Shoot', behavior: 'hold' },
    ] } } },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 240 }, fit: 'responsive' },
    view: 'topdown', dimension: '2d', capabilities: [], palette: { categories: [], items: [] }, tools: [], gizmos: {},
    saves: true, saveSchema: 1, overrides: { aliases: {}, retired: [] },
  },
  designSchema: z.object({}), controls: [],
  async mount(host) {
    if (asks === 'field') document.body.insertAdjacentHTML('beforeend', '<input>');
    if (asks === 'imported') {
      let typed = '';
      const sink = { text: (text) => say((typed += text)), tapKey: () => {} };
      createTextInput(window, sink).request({ x: 0, y: 0, width: 100, height: 20 });
    }
    host.input.on('confirm', async (down) => {
      if (!down || open || asks === 'never') return;
      if (continued) return say('continued');
      if (names.length === offered.length) return say(names.join() + ' play');
      open = true;
      names.push(await host.textEntry.open({ kind: 'name', maxLength: 16, initial: offered[names.length] }));
      open = false;
      say(names.join());
    });
    let since = 0;
    host.input.on('a', (down) => {
      if (down) since = performance.now();
      else if (since) say(performance.now() - since >= 100 ? 'held' : 'too short');
    });
    return {
      pause() {}, resume() {}, dispose() {}, applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: 1, data: {} }), restore: () => { continued = asks !== 'anyway'; },
      net: { spawn() {}, despawn() {}, snapshot: () => ({ tick: 0, state: null }), applySnapshot() {}, hud: () => ({}) },
    };
  },
}).then(() => window.dispatchEvent(new Event('gm-frame-ready')));
`;

let browser: Awaited<ReturnType<typeof launch>>;
let host: string;
let game: string;

async function bundle(contents: string): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts' },
    bundle: true,
    write: false,
    format: 'esm',
  });
  return outputFiles[0]!.text;
}

beforeAll(async () => {
  [browser, host, game] = await Promise.all([launch(), bundle(HOST), bundle(GAME)]);
}, 60_000);
afterAll(async () => {
  await browser.close();
});

const phone = { width: 390, height: 844 };

async function blankPhone(): Promise<Page> {
  const context = await browser.newContext({ viewport: phone, hasTouch: true, isMobile: true });
  return context.newPage();
}

async function start(page: Page, setup: Setup): Promise<void> {
  await page.goto('http://play.test/');
  await page.evaluate((value) => Object.assign(window, { __setup: value }), { ...setup, game });
  await page.addScriptTag({ content: host, type: 'module' });
  await page.waitForFunction(() => (window as unknown as { __started?: boolean }).__started);
}

/** A phone page with the game on its title. */
async function open(setup: Setup = {}): Promise<Page> {
  const page = await blankPhone();
  await page.addInitScript(installPlayTrace);
  await page.route('http://play.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><button class="studio-back-button" style="position:fixed;left:12px;top:12px;z-index:1">Back</button><div class="game-frame" style="position:fixed;inset:0"></div>',
    }),
  );
  await start(page, setup);
  return page;
}

const frameOf = (page: Page) => page.frameLocator('.game-frame iframe');

/** Takes each step the way the play check does; answers with what the game then says. */
async function walk(page: Page, path: string, timeout = 10_000): Promise<string> {
  for (const step of path.split('>')) await tapGameStep(page, frameOf(page), step, timeout);
  await page.waitForTimeout(200);
  return frameOf(page).locator('p').innerText();
}

const TIMED_OUT = /^locator\.tap: Timeout \d+ms exceeded/u;

it("accepts four offered names with Done in OGM's own entry, then plays", async () => {
  const names = Array(4).fill('host:confirm>host:done').join('>');
  expect(await walk(await open(), `${names}>host:confirm`)).toBe('Ada,Ben,Cleo,Dot play');
});

it("types a name in OGM's field, in the game's own and in an imported game's", async () => {
  expect(await walk(await open(), 'host:confirm>type:jo Ann>host:done')).toBe('Adajo Ann');
  const own = await open({ asks: 'field' });
  await walk(own, 'type:Jo Ann-2');
  expect(await frameOf(own).locator('input').inputValue()).toBe('Jo Ann-2');
  expect(await walk(await open({ asks: 'imported' }), 'type:Jo Ann-2')).toBe('Jo Ann-2');
});

it('taps the letters of an app from before #3833, which has no field', async () => {
  const page = await blankPhone();
  const keys = ['J', 'O', 'A', 'N', ' '].map(
    (key) => `<button aria-label="${key === ' ' ? 'Space' : key}" onclick="said.append('${key}')">${key}</button>`,
  );
  await page.setContent(`<dialog data-gm-text-entry open>${keys.join('')}</dialog><pre id="said"></pre>`);
  await tapGameStep(page, frameOf(page), 'type:jo Ann', 10_000);
  expect(await page.locator('#said').textContent()).toBe('JO ANN');
});

it("taps a spot of the picture through OGM's touch surface, as a finger does", async () => {
  const page = await blankPhone();
  const canvas = '<body style=margin:0><canvas width=300 height=200 style=display:block></canvas>';
  await page.setContent(
    `<body style="margin:0"><div class="game-frame"><iframe style="border:0;width:300px;height:200px" srcdoc="${canvas}"></iframe></div>
    <div data-ogm-touch-surface style="position:fixed;inset:0" onpointerdown="said.append(Math.round(event.clientX) + ',' + Math.round(event.clientY))"></div><pre id="said"></pre>`,
  );
  await tapGameStep(page, frameOf(page), '@0.5,0.25', 3_000);
  expect(await page.locator('#said').textContent()).toBe('150,50');
});

it('fails a new game that never asks for the name, as a tap that timed out', async () => {
  const page = await open({ asks: 'never' });
  await expect(walk(page, 'host:confirm>host:done', 1_500)).rejects.toThrow(TIMED_OUT);
  await expect(walk(page, 'host:confirm>type:Kevin', 1_500)).rejects.toThrow(TIMED_OUT);
});

it('passes the name steps of a saved game that continues, but answers one that asks anyway', async () => {
  const path = 'host:confirm>type:Kevin>host:done>host:confirm';
  expect(await walk(await open({ saved: true }), `${path}>host:done`)).toBe('continued');
  expect(await walk(await open({ saved: 'bytes' }), `${path}>host:done`)).toBe('continued');
  expect(await walk(await open({ saved: true, asks: 'anyway' }), `${path}>host:done`)).toBe('AdaKevin,Ben');
}, 60_000);

it("looks for Back on the screen after Done or a game's own button, not behind the keyboard", async () => {
  const page = await open();
  const screens = [
    { id: 'keyboard', tap: ['host:confirm'] },
    { id: 'typing', tap: ['host:confirm', 'type:Kevin'] },
    { id: 'named', tap: ['host:confirm', 'host:done'] },
    { id: 'shot', tap: ['host:a'] },
  ];
  const options = { reload: () => start(page, {}), deadline: Date.now() + 60_000, timeoutMs: 10_000, titleMs: 10_000 };
  expect(await walkBackScreens(page, screens, options)).toEqual([
    { id: 'named', back: true },
    { id: 'shot', back: true },
  ]);
});

it('taps a game button that shows only an icon by its accessible name, and still misses one that is not there', async () => {
  const page = await blankPhone();
  await page.setContent(
    `<div class="game-frame"><iframe srcdoc="<button aria-label='Play' onclick='document.title=1;this.dataset.hit=1'>` +
      `<svg width='20' height='20'></svg></button><button>Endless</button>"></iframe></div>`,
  );
  const game = page.frameLocator('.game-frame iframe');
  expect(await reachTitle(page, 'Play', 5_000)).toBe(true);
  await tapGameStep(page, game, 'Play', 5_000);
  expect(await game.getByRole('button', { name: 'Play' }).getAttribute('data-hit')).toBe('1');
  await tapGameStep(page, game, 'Endless', 5_000);
  await expect(tapGameStep(page, game, 'Online', 500)).rejects.toThrow('Timeout');
  await page.close();
});

it('holds the live button of a declared action, whatever its label (#3151)', async () => {
  const page = await open();
  /* An inactive layout keeps its own copy of the control. */
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<button data-action="a" hidden>Shoot</button><button data-action="a" aria-disabled="true">Shoot</button>',
    ),
  );
  expect(await walk(page, 'host:a')).toBe('held');
  await expect(walk(page, 'host:shoot', 1_500)).rejects.toThrow('button[data-action="shoot"]');
});

it("finds OGM's own controls in the game's frame, with room for the stick's nub", async () => {
  const page = await blankPhone();
  const at = (left: number, top: number, size: number) =>
    `style="position:fixed;box-sizing:border-box;left:${left}px;top:${top}px;width:${size}px;height:${size}px"`;
  await page.setContent(
    `<button ${at(30, 60, 50)}>Menu</button><button hidden>Old</button><div data-stick="move" ${at(100, 200, 40)}></div>`,
  );
  const [button, stick, ...rest] = await ownControls(page, { x: 10, y: 20, width: 200, height: 400 });
  expect(button).toEqual({ left: 0.1, top: 0.1, width: 0.25, height: 0.125 });
  expect(stick).toEqual({ left: 0.34, top: 0.395, width: 0.42, height: 0.21 });
  expect(rest).toEqual([]);
});

it("measures a sideways game without OGM's buttons in the bars around it (#3727)", async () => {
  const page = await open();
  await frameOf(page)
    .locator('body')
    .evaluate((body) => {
      body.style.background = '#000';
      body.innerHTML =
        '<div style="position:fixed;inset:312px 0;background:#396"><b style="position:absolute;left:40px;top:90px;width:24px;height:16px;background:#fff"></b></div>';
    });
  const shot = () => page.screenshot({ scale: 'css' });
  const before = await shot();
  await frameOf(page)
    .locator('b')
    .evaluate((hero) => (hero.style.left = '80px'));
  const after = await shot();
  const own = await ownControls(page, { x: 0, y: 0, ...phone });
  expect(await changedShare(before, after)).toBeLessThan(0.005);
  expect(await changedShare(before, after, own)).toBeGreaterThan(0.005);
});
