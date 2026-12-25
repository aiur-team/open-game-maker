import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

import type { ShellCheck, ShellCheckName } from '../src/qa/shell-checks.js';
import { loadedBridgeFixture } from './bridge-fixture.js';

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

/** Runs one check on the bridge fixture, with this script and these manifest entries added to it. */
async function check(name: ShellCheckName, script: string, manifest: Record<string, unknown>): Promise<ShellCheck> {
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
    await exec(process.execPath, [runner, out, JSON.stringify({ dist, taps: [], keys: [], software })]);
    return JSON.parse(readFileSync(out, 'utf8')) as ShellCheck;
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
});

it('proves nothing about the saves of a game without any', async () => {
  expect(await check('two-devices', '', { saves: false })).toMatchObject({ verdict: 'inconclusive' });
});
