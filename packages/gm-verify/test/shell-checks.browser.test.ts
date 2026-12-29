import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it as inTurn } from 'vitest';

import type { ShellCheck, ShellCheckName } from '../src/qa/shell-checks.js';
import { loadedBridgeFixture } from './bridge-fixture.js';

/** Together (`maxConcurrency`): a check mostly waits, for a sound to come back or a save to arrive. */
const it = inTurn.concurrent;
const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));

/** A game that hums from its first tap on. */
const HUM = `
addEventListener('pointerdown', () => {
  const context = new AudioContext();
  const tone = context.createOscillator();
  const level = context.createGain();
  level.gain.value = 0.2;
  tone.connect(level);
  level.connect(context.destination);
  tone.start();
}, { once: true });
`;

/** A game that saves when the app pauses it, as the SDK does. */
const SAVE = `
const { messages } = window.__fixture;
messages.push = (message) => {
  if (message.t === 'lifecycle.pause') send('save.write', { saveSchemaVersion: 1, data: { scene: 'cave' } });
  return Array.prototype.push.call(messages, message);
};
`;

/** A game that asks for "New game" before "Play" and saves then, unless the app handed it a save to go on from. */
const FRESH = `${SAVE}
const start = Object.assign(document.createElement('button'), { textContent: 'New game' });
start.onclick = () => send('save.write', { saveSchemaVersion: 1, data: { scene: 'cave' } });
document.body.append(start, Object.assign(document.createElement('button'), { textContent: 'Play' }));
/* It holds its start for a save, as an SDK game does, and shows its first frame only once the app lets it go on. */
const post = MessagePort.prototype.postMessage;
const held = [];
let resumed = false;
MessagePort.prototype.postMessage = function (data, ...rest) {
  const message = typeof data === 'string' && JSON.parse(data);
  if (message && message.t === 'ready') data = JSON.stringify({ ...message, payload: { ...message.payload, startupHold: true } });
  if (!resumed && message && message.t.startsWith('load.')) return void held.push(() => post.call(this, data, ...rest));
  return post.call(this, data, ...rest);
};
const saving = messages.push;
messages.push = (message) => {
  if (message.t === 'save.restore') {
    start.remove();
    send('save.restored', { save: message.payload }, message.id);
  }
  if (message.t === 'lifecycle.resume' && !resumed) {
    resumed = true;
    held.splice(0).forEach((deliver) => deliver());
  }
  return saving(message);
};
`;

/** A game that saves every 25 s, and not when the app pauses it. */
const TIMED = `setInterval(() => send('save.write', { saveSchemaVersion: 1, data: { scene: 'cave' } }), 25_000);`;

/** Runs one check on the bridge fixture, with this script and these manifest entries added to it. */
async function check(
  name: ShellCheckName,
  script: string,
  manifest: Record<string, unknown>,
  taps: string[] = [],
): Promise<ShellCheck & { pictures: string[] }> {
  const root = mkdtempSync(join(tmpdir(), 'gm-shell-check-'));
  try {
    const dist = join(root, 'dist');
    cpSync(fixture, dist, { recursive: true });
    const read = (file: string) => readFileSync(join(dist, file), 'utf8');
    writeFileSync(join(dist, 'manifest.json'), JSON.stringify({ ...JSON.parse(read('manifest.json')), ...manifest }));
    const inline = /<script type="module">([\s\S]*?)<\/script>/;
    const source = read('index.html');
    writeFileSync(join(dist, 'fixture.js'), `${loadedBridgeFixture(inline.exec(source)![1]!)}\n${script}`);
    writeFileSync(join(dist, 'index.html'), source.replace(inline, '<script type="module" src="fixture.js"></script>'));
    // eslint-disable-next-line no-restricted-properties -- browser test harness reads its own GL switch
    const software = process.env.GM_VERIFY_SOFTWARE_GL === '1';
    const runner = fileURLToPath(new URL(`../dist/app-capture/${name}.js`, import.meta.url));
    const out = join(root, 'result.json');
    await exec(process.execPath, [runner, out, JSON.stringify({ dist, taps, keys: [], software })]);
    const pictures = readdirSync(root).filter((file) => file.endsWith('.png'));
    return { ...(JSON.parse(readFileSync(out, 'utf8')) as ShellCheck), pictures };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it('hears the sound of a game come back after each interruption', async () => {
  const result = await check('sound-resume', HUM, {});
  expect(result).toMatchObject({ verdict: 'pass', reasons: [] });
});

it('proves nothing about the sound of a silent game', async () => {
  expect(await check('sound-resume', '', {})).toMatchObject({ verdict: 'inconclusive' });
});

it('sees the second device save and the first keep its save back', async () => {
  const result = await check('two-devices', SAVE, { saves: true });
  expect(result).toMatchObject({ verdict: 'pass', reasons: [] });
  expect(result.pictures.sort()).toEqual(['result-device1.png', 'result-device2.png']);
});

it('plays on the second device until a game that saves on a timer saves there', async () => {
  const result = await check('two-devices', TIMED, { saves: true });
  expect(result).toMatchObject({ verdict: 'pass', reasons: [] });
});

it('takes every kind of play step a manifest can give, not only words', async () => {
  const canvas = "document.body.append(Object.assign(document.createElement('canvas'), { width: 200, height: 200 }));";
  const result = await check('sound-resume', `${canvas}\n${HUM}`, {}, ['@0.5,0.5']);
  expect(result).toMatchObject({ verdict: 'pass', reasons: [] });
});

it('goes on from the save on the second device, past the play steps only a fresh start has', async () => {
  const result = await check('two-devices', FRESH, { saves: true }, ['New game', 'Play']);
  expect(result).toMatchObject({ verdict: 'pass', reasons: [], measured: { skippedOnSecond: ['New game'] } });
});

it('proves nothing about the saves of a game without any', async () => {
  expect(await check('two-devices', '', { saves: false })).toMatchObject({ verdict: 'inconclusive' });
});
