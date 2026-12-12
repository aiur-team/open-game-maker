import assert from 'node:assert/strict';
import { log } from 'node:console';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { PNG } from 'pngjs';

import { encodeReplay } from '../../scripts/replay.mjs';
import { stagePlayerFixture } from './fixture.mjs';
import { verifySaveExport } from './save-export.mjs';

const at = (name) => fileURLToPath(new URL(name, import.meta.url));
const runtime = resolve(process.env.OGM_RUNTIME_TEST_BINARY ?? at('../../build/x86/ogmrt'));
const emulator = process.env.OGM_RUNTIME_TEST_EMULATOR;
const sysroot = process.env.OGM_RUNTIME_TEST_SYSROOT;
const bundle = at('../../dist/player.js');
const goldens = at('./goldens/');
const refresh = process.argv.includes('--refresh');
const saveExportOnly = process.argv.includes('--save-export');
const scratch = mkdtempSync(join(tmpdir(), 'ogm-player-replay-'));

// Standard pad-mask parity with @ogm/contracts/host-buttons.
const south = 1 << 0;
const east = 1 << 1;
const down = 1 << 13;
const right = 1 << 15;
const settings = [down, down, east];
const scenarios = [
  { name: 'library-ready', buttons: [], tick: 75 },
  { name: 'library-downloading', buttons: [], tick: 75 },
  { name: 'settings', buttons: settings, tick: 34 },
  { name: 'unpaired', buttons: [], tick: 34 },
  { name: 'who', buttons: [east], tick: 34 },
  { name: 'quit', buttons: [south], tick: 34 },
];

function replay({ name, buttons, presses = [], tick, screen, confirm, dump, captures = [], prepare, status = 0 }) {
  const directory = join(scratch, `${name}-${screen}`);
  const { root, run, sys } = stagePlayerFixture(directory, name, confirm);
  prepare?.(root);
  const input = join(directory, 'pad.bin');
  const timedButtons = buttons.map((mask, index) => ({ mask, tick: 8 + index * 6 }));
  writeFileSync(
    input,
    encodeReplay([...timedButtons, ...presses].flatMap((press) => [press, { mask: 0, tick: press.tick + 2 }])),
  );
  const args = [
    '--player',
    bundle,
    '--test-api',
    '--presenter',
    'none',
    '--pad-id',
    'miyoo-mini-flip',
    '--replay',
    input,
    '--screen',
    screen,
    '--ticks',
    String(tick + 1),
    '--quiet',
  ];
  if (dump) args.push('--dump-screen', `${tick}:${dump}`);
  for (const capture of captures) args.push('--dump-screen', `${capture.tick}:${capture.path}`);
  const emulatorArgs = emulator ? [...(sysroot ? ['-L', sysroot] : []), runtime] : [];
  const result = spawnSync(emulator ?? runtime, [...emulatorArgs, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      OGM_ROOT: root,
      OGM_RUN: run,
      OGM_SYSROOT: sys,
      OGM_AUDIO: 'null',
      OGM_FIRMWARE: 'stock',
      OGM_RUNTIME: join(root, 'runtime/0.4.0'),
      OGM_EPOCH_MS: '1797076800000',
    },
    timeout: 10_000,
  });
  assert.equal(result.status, status, result.error?.message ?? `${name} ${screen}\n${result.stdout}${result.stderr}`);
  if (name === 'library-ready') {
    assert.equal(JSON.parse(readFileSync(join(root, 'data/update-state.json'), 'utf8')).phase, 'ready');
  }
  if (name === 'library-downloading') {
    assert.match(readFileSync(join(run, 'net/000000000003.req'), 'utf8'), /\.ogmpak\n/u);
  }
  return { root, run };
}

function verifyExistingScenarios() {
  if (refresh) mkdirSync(goldens, { recursive: true });
  for (const scenario of scenarios) {
    for (const screen of ['640x480', '752x560']) {
      const filename = `${scenario.name}-${screen}.png`;
      const dump = join(scratch, filename);
      replay({ ...scenario, screen, dump });
      const output = readFileSync(dump);
      const { width, height } = PNG.sync.read(output);
      assert.equal(`${width}x${height}`, screen);
      const target = join(goldens, filename);
      if (refresh) writeFileSync(target, output);
      else assert.ok(output.equals(readFileSync(target)), `Player frame differs from ${filename}`);
    }
  }
  for (const [confirm, button] of [
    ['auto', east],
    ['south', south],
  ]) {
    const { run } = replay({
      name: `launch-${confirm}`,
      screen: '640x480',
      confirm,
      buttons: [button, right, button],
      tick: 34,
      status: 10,
    });
    assert.equal(readFileSync(join(run, 'next-game'), 'utf8').split('\n')[0], 'blobs-flip');
    assert.equal(
      JSON.parse(readFileSync(join(run, 'session.json'), 'utf8')).profileId,
      'prf_00000000000000000000000002',
    );
  }
  const { root, run } = replay({ name: 'update-offline', buttons: [east], tick: 34, screen: '640x480' });
  assert.equal(readFileSync(join(root, 'games/blobs-flip/current'), 'utf8').trim(), 'bld_00000000000000000000000003');
  assert.throws(() => readFileSync(join(run, 'next-game')), { code: 'ENOENT' });
  log(
    `${scenarios.length * 2} Player frames ${refresh ? 'updated' : 'matched'}, both confirm settings selected the right profile, and Update all installed offline.`,
  );
}

try {
  if (!saveExportOnly) verifyExistingScenarios();
  verifySaveExport({ replay, scratch, settings, confirm: east, back: south, down });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
