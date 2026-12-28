import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';

import { INPUT_CASES, INPUT_CHECK_RESULT, inputVerdict, type InputResult } from '../src/qa/input-check.js';
import { loadedBridgeFixture } from './bridge-fixture.js';

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/input-check.js', import.meta.url));

/*
 * One small game drawn on a canvas, as an imported engine draws it: a title with New Game, then a hero that walks.
 * - `deaf` is the reported fault: New Game answers only a key, so a finger and a mouse can do nothing.
 * - `covered` shows the controls of play on its title, and its stick takes the taps on New Game.
 */
type Fault = 'deaf' | 'covered' | undefined;
const script = (fault: Fault) => `
const root = document.getElementById('canvas');
root.textContent = '';
const canvas = root.appendChild(document.createElement('canvas'));
const context = canvas.getContext('2d');
let playing = false;
let hero = 0;
const area = () => ({ x: innerWidth * 0.1, y: innerHeight * 0.6, width: innerWidth * 0.3, height: 60 });
const draw = () => {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  context.fillStyle = playing ? '#3c7a3c' : '#101830';
  context.fillRect(0, 0, innerWidth, innerHeight);
  context.fillStyle = '#fff';
  const { x, y, width, height } = area();
  if (playing) context.fillRect(innerWidth * 0.2 + hero, innerHeight * 0.4, 60, 60);
  else context.fillRect(x, y, width, height);
};
const controls = (layout) => send('host.controls', { layout });
const start = () => { playing = true; controls('gameplay'); draw(); };
const walk = () => { hero = (hero + 90) % 180; draw(); };
window.__gmHitAreas = { start: () => (playing ? null : area()) };
addEventListener('resize', draw);
draw();
const opened = setInterval(() => {
  if (!ready) return;
  clearInterval(opened);
  if (!playing) controls('${fault === 'covered' ? 'gameplay' : 'none'}');
}, 50);
addEventListener('keydown', ({ code }) => {
  if (!playing && code === 'Enter') start();
  else if (playing && code === 'ArrowRight') walk();
});
${
  fault === 'deaf'
    ? ''
    : `canvas.addEventListener('click', ({ clientX, clientY }) => {
  const { x, y, width, height } = area();
  if (!playing && clientX >= x && clientX <= x + width && clientY >= y && clientY <= y + height) start();
});`
}
let read = 0;
let held = false;
setInterval(() => {
  for (const { t, payload } of fixture.messages.slice(read)) {
    if (t !== 'input.frame') continue;
    const { actions = {} } = payload;
    const pushed = Math.abs(actions.move?.x ?? 0) > 0.3;
    if (!playing && actions.confirm === true && payload.source !== 'touch') start();
    else if (playing && pushed && !held) walk();
    if ('move' in actions) held = pushed;
  }
  read = fixture.messages.length;
}, 30);
`;

const root = mkdtempSync(join(tmpdir(), 'gm-inputs-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function makeGame(name: string, fault: Fault): string {
  const game = join(root, name);
  cpSync(fixture, game, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(game, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  const confirm = { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap' };
  writeFileSync(
    join(game, 'manifest.json'),
    JSON.stringify({
      ...manifest,
      start: { tap: 'hit:start' },
      controlBindings: { Enter: 'confirm', ArrowRight: 'move.right' },
      inputs: {
        actions: { move: 'stick', confirm: 'button' },
        controls: { gameplay: { layout: 'stick', stick: 'move', buttons: [confirm] } },
      },
    }),
  );
  const html = readFileSync(join(game, 'index.html'), 'utf8');
  const source = html.match(/<script type="module">([\s\S]*?)<\/script>/)![1]!;
  writeFileSync(join(game, 'fixture.js'), `${loadedBridgeFixture(source)}\n${script(fault)}`);
  writeFileSync(
    join(game, 'index.html'),
    html.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module" src="fixture.js"></script>'),
  );
  return game;
}

async function check(name: string, fault?: Fault, only?: string[]): Promise<InputResult[]> {
  const out = join(root, `${name}-out`);
  // eslint-disable-next-line no-restricted-properties -- browser test harness reads its own GL switch
  const software = process.env.GM_VERIFY_SOFTWARE_GL === '1';
  await exec(process.execPath, [runner, out, JSON.stringify({ dist: makeGame(name, fault), software, only })]);
  return JSON.parse(readFileSync(join(out, INPUT_CHECK_RESULT), 'utf8')) as InputResult[];
}

it('passes a game that starts and plays every way', async () => {
  const results = await check('good');
  expect(results.filter(({ verdict }) => verdict !== 'pass')).toEqual([]);
  expect(inputVerdict(results)).toBe('pass');
}, 900_000);

/* The game that was released: its author tried a mouse and keys in its own page and every one of those tests passed. */
it('fails a game whose New Game button takes no tap and no click', async () => {
  const ways = ['touch-tablet-webkit', 'touch-phone-chromium', 'mouse', 'keyboard'];
  const results = await check('deaf', 'deaf', ways);
  const verdict = Object.fromEntries(results.map(({ id, verdict }) => [id, verdict]));
  for (const { id, way } of INPUT_CASES.filter(({ id }) => ways.includes(id)))
    expect([id, verdict[id]]).toEqual([id, way === 'touch' || way === 'mouse' ? 'fail' : 'pass']);
  expect(inputVerdict(results)).toBe('fail');
}, 1_500_000);

it('says when the on-screen controls lie over the start button', async () => {
  const results = await check('covered', 'covered', ['touch-tablet-chromium']);
  expect(results.at(-1)).toMatchObject({ verdict: 'fail', reason: expect.stringContaining('controls lie over it') });
}, 600_000);
