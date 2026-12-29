import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';

import { keyboardInputs, touchInputs, type ReachRun, type ReachWay } from '../src/qa/reach.js';
import { loadedBridgeFixture } from './bridge-fixture.js';

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/reach.js', import.meta.url));

const BINDINGS = { Enter: 'confirm', ArrowRight: 'move.right' };

/*
 * One tiny game, whose ?scenario= chooses what it does:
 * - both: a key or a tap turns the lights on or off.
 * - keys: only a key does.
 * - storm: no input does anything, but lightning flashes somewhere every 1.6 s and is gone after 0.9 s, over a pulse.
 */
const screens = `
const screen = new URLSearchParams(location.search).get('scenario');
const root = document.getElementById('canvas');
let lit = false;
const flip = () => {
  lit = !lit;
  root.style.background = lit ? '#f0f0f0' : '#101010';
};
if (screen === 'keys' || screen === 'both') addEventListener('keydown', flip);
if (screen === 'both') addEventListener('pointerdown', flip);
if (screen === 'storm') {
  root.style.position = 'relative';
  const block = (style) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:absolute;width:20%;height:20%;background:#fff;' + style;
    root.append(box);
    return box;
  };
  const pulse = block('left:0;top:0');
  const beat = () => {
    pulse.style.opacity = String(0.5 + 0.3 * Math.sin(performance.now() / 300));
    requestAnimationFrame(beat);
  };
  beat();
  setInterval(() => {
    const flash = block('left:' + (20 + Math.random() * 60) + '%;top:' + (20 + Math.random() * 60) + '%');
    setTimeout(() => flash.remove(), 900);
  }, 1600);
}
`;

function makeGame(root: string): string {
  const game = join(root, 'game');
  cpSync(fixture, game, { recursive: true });
  const manifestPath = join(game, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    manifestPath,
    JSON.stringify({
      ...manifest,
      controlBindings: BINDINGS,
      scenarios: ['both', 'keys', 'storm'],
    }),
  );
  const html = join(game, 'index.html');
  const source = readFileSync(html, 'utf8');
  const script = source.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('bridge fixture script missing');
  writeFileSync(join(game, 'fixture.js'), `${loadedBridgeFixture(script)}\n${screens}`);
  writeFileSync(
    html,
    source.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module" src="fixture.js"></script>'),
  );
  return game;
}

const root = mkdtempSync(join(tmpdir(), 'gm-reach-test-'));
const dist = makeGame(root);
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function reach(scenario: string, way: ReachWay): Promise<ReachRun> {
  const plan = {
    dist,
    ways: [{ way, inputs: way === 'keyboard' ? keyboardInputs(BINDINGS) : touchInputs([]) }],
    seconds: 1,
    // eslint-disable-next-line no-restricted-properties -- browser test harness reads its own GL switch
    software: process.env.GM_VERIFY_SOFTWARE_GL === '1',
    scenario,
  };
  await exec(process.execPath, [runner, root, JSON.stringify(plan)]);
  return (JSON.parse(readFileSync(join(root, 'reach.json'), 'utf8')) as ReachRun[])[0]!;
}

it('passes a game that answers keys and taps', async () => {
  expect(await reach('both', 'keyboard')).toMatchObject({ verdict: 'pass', answered: { 'confirm (Enter)': 1 } });
  expect(await reach('both', 'touch')).toMatchObject({ verdict: 'pass' });
}, 120_000);

it('fails touch on a game that takes only keys', async () => {
  expect(await reach('keys', 'keyboard')).toMatchObject({ verdict: 'pass' });
  expect(await reach('keys', 'touch')).toMatchObject({ verdict: 'fail', answered: {} });
}, 300_000);

it('fails a screen that flashes by itself and answers no key', async () => {
  const run = await reach('storm', 'keyboard');
  expect(run).toMatchObject({ verdict: 'fail', silent: ['confirm (Enter)', 'move.right (ArrowRight)'] });
  expect(existsSync(join(root, 'keyboard-dead.png'))).toBe(true);
}, 120_000);
