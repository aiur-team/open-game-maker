import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const runtime = fileURLToPath(new URL('..', import.meta.url));
const gate = join(runtime, 'scripts/perf-gate.mjs');
const bin = join(runtime, 'build/x86/ogmrt');
const deviceId = 'miyoo-mini-flip';
const { engine } = JSON.parse(readFileSync(join(runtime, 'perf/budgets.json'), 'utf8'));

function run(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ogmrt-perf-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'budgets.json');
  const report = join(dir, 'report.json');
  const device = {
    msPerWorkUnit: null,
    msPerMIr: null,
    frameBudgetMs: 33.3,
    calibratedAt: null,
    calibratedBy: null,
    source: 'fixture',
  };
  const game = {
    id: 'perf-work',
    bundle: 'perf/fixtures/work-1x.js',
    args: ['--test-api'],
    ticks: 120,
    maxWorkUnitsPer60: 0,
    maxBootWorkUnits: 5,
    measured: null,
  };
  const budgets = { version: 1, engine, irTolerancePct: 5, devices: { [deviceId]: device }, games: [game] };

  function gateRun(expected, args = [], env = {}) {
    writeFileSync(config, JSON.stringify(budgets));
    rmSync(report, { force: true });
    const result = spawnSync(process.execPath, [gate, '--budgets', config, '--json', report, ...args], {
      cwd: runtime,
      env: { ...process.env, CI: '', ...env },
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stderr || result.stdout);
    return { ...result, row: () => JSON.parse(readFileSync(report, 'utf8')).games[0] };
  }

  function baseline() {
    gateRun(0, ['--update']);
    Object.assign(game, JSON.parse(readFileSync(config, 'utf8')).games[0]);
    assert.ok(game.measured.maxWorkUnitsPer60 > 0);
    assert.equal(game.maxWorkUnitsPer60, Math.ceil(game.measured.maxWorkUnitsPer60 * 1.25));
    assert.equal(game.maxBootWorkUnits, Math.ceil(game.measured.bootWorkUnits * 1.25) + 2);
  }

  return { dir, budgets, game, device, gateRun, baseline };
}

function writeExecutable(path, text) {
  writeFileSync(path, text, { mode: 0o755 });
}

function profileTools(dir) {
  const base = join(dir, 'base-bin');
  copyFileSync(bin, base);
  writeExecutable(
    join(dir, 'setarch'),
    `#!/bin/sh
if [ "$1" = --version ]; then
  echo 'setarch-fixture'
  exit 0
fi
[ "$1" = -R ] || exit 2
shift
exec "$@"
`,
  );
  writeExecutable(
    join(dir, 'valgrind'),
    `#!/bin/sh
if [ "$1" = --version ]; then
  echo 'valgrind-fixture'
  exit 0
fi
[ "$1" = --tool=callgrind ] && [ "$2" = --callgrind-out-file=/dev/null ] || exit 2
shift 2
case "$1" in
  */base-bin) ir=1000000;;
  *)
    ir="$PERF_TEST_HEAD_IR"
    if [ -n "$PERF_TEST_IR_OUTLIER_MARKER" ] && [ ! -f "$PERF_TEST_IR_OUTLIER_MARKER" ]; then
      : > "$PERF_TEST_IR_OUTLIER_MARKER"
      ir=5000000
    fi
    ;;
esac
"$@" || exit "$?"
printf '==42== Collected : %s\n' "$ir" >&2
`,
  );
  return { base, env: { PATH: `${dir}${delimiter}${process.env.PATH}` } };
}

test('native work is stable over three no-op runs', (t) => {
  const { dir, game, gateRun, baseline } = run(t);
  baseline();
  const scenario = join(dir, 'noop.js');
  writeFileSync(scenario, `${readFileSync(join(runtime, game.bundle), 'utf8')}// no-op\n`);
  game.bundle = scenario;

  const row = gateRun(0, ['--runs', '3']).row();
  assert.equal(row.wuPer60, game.measured.maxWorkUnitsPer60);
  assert.equal(row.boot, game.measured.bootWorkUnits);
  assert.equal(row.ok, true);

  const profiled = gateRun(0, ['--base-bin', bin]);
  const { irDeltaPct } = profiled.row();
  if (irDeltaPct === null) {
    assert.notEqual(process.env.CI, 'true', profiled.stdout);
    assert.match(profiled.stdout, /skipped: (valgrind|setarch) not installed/);
  } else {
    assert.ok(Math.abs(irDeltaPct) < 1, `same binary Ir drifted by ${irDeltaPct}%`);
  }
});

test('doubling per-tick work breaches the committed-baseline rule', (t) => {
  const { game, gateRun, baseline } = run(t);
  baseline();
  game.bundle = 'perf/fixtures/work-2x.js';

  const result = gateRun(1);
  assert.match(result.stdout, /perf-work.+FAIL wu\/60/);
  assert.ok(result.row().wuPer60 > game.maxWorkUnitsPer60);
});

test('boot work is gated independently of per-tick work', (t) => {
  const { dir, game, gateRun } = run(t);
  game.bundle = join(dir, 'boot.js');
  writeFileSync(game.bundle, 'const work = []; for (let i = 0; i < 50000; i++) work.push(i * 1.5);');
  game.maxBootWorkUnits = 0;
  game.maxWorkUnitsPer60 = 100_000;

  const result = gateRun(1);
  assert.match(result.stdout, /FAIL boot/);
  assert.ok(result.row().boot > 0);
});

test('a text replay reaches every native run', (t) => {
  const { dir, game, gateRun, baseline } = run(t);
  baseline();
  const fixture = readFileSync(join(runtime, 'perf/fixtures/work-2x.js'), 'utf8');
  game.bundle = join(dir, 'replay.js');
  writeFileSync(
    game.bundle,
    fixture.replace(
      'globalThis.tick = () => {',
      'globalThis.tick = () => {\n  if (!navigator.getGamepads()[0].buttons[15].pressed) return;',
    ),
  );
  assert.ok(gateRun(0).row().wuPer60 <= game.maxWorkUnitsPer60);
  game.replay = join(dir, 'pressed.txt');
  writeFileSync(game.replay, '0 32768\n');
  assert.match(gateRun(1, ['--runs', '3']).stdout, /FAIL wu\/60/);
});

test('a runtime crash fails and surfaces the runtime diagnostic', (t) => {
  const { game, gateRun } = run(t);
  game.bundle = 'test/fixtures/throw.js';

  const result = gateRun(1);
  const diagnostics = `${result.stdout}\n${result.stderr}`;
  assert.match(diagnostics, /ogmrt exited 2/);
  assert.match(diagnostics, /RangeError: boom/);

  game.bundle = 'test/fixtures/exit.js';
  assert.match(gateRun(1).stdout, /ogmrt ran 5\/120 ticks/);
});

test('changing work measurements fail the repeatability check', (t) => {
  const { dir, game, gateRun } = run(t);
  const changingBin = join(dir, 'ogmrt');
  writeExecutable(
    changingBin,
    `#!/bin/sh
if [ "$1" = --version ]; then
  echo 'ogmrt 0.1.0 ${engine}'
  exit 0
fi
if [ -f "$PERF_TEST_RUN_MARKER" ]; then
  units=2
else
  : > "$PERF_TEST_RUN_MARKER"
  units=1
fi
printf 'summary ticks=120 boot_work_units=1 work_units=%s max_wu_per60=1 heap_peak_kb=1\n' "$units"
`,
  );
  game.maxWorkUnitsPer60 = 10;

  const result = gateRun(1, ['--bin', changingBin, '--runs', '3'], {
    PERF_TEST_RUN_MARKER: join(dir, 'first-run'),
  });
  assert.match(result.stdout, /nondeterministic work units/);
});

test('the median callgrind comparison fails independently of steady work units', (t) => {
  const { dir, game, gateRun } = run(t);
  const { base, env } = profileTools(dir);
  game.maxWorkUnitsPer60 = 100_000;

  const result = gateRun(1, ['--base-bin', base, '--runs', '3'], {
    ...env,
    PERF_TEST_HEAD_IR: '1200000',
    PERF_TEST_IR_OUTLIER_MARKER: join(dir, 'profiled-head'),
  });
  assert.match(result.stdout, /FAIL Ir/);
  const row = result.row();
  assert.equal(row.irHead, 1_200_000);
  assert.equal(row.irBase, 1_000_000);
  assert.equal(row.irDeltaPct, 20);
});

test('a calibrated device applies both terms of the estimated frame cost', (t) => {
  const { dir, game, device, gateRun } = run(t);
  const { base, env } = profileTools(dir);
  game.maxWorkUnitsPer60 = 100_000;
  Object.assign(device, {
    msPerWorkUnit: 2,
    msPerMIr: 3,
    frameBudgetMs: 0.01,
    calibratedAt: '2026-12-12',
    calibratedBy: 'fixture',
  });

  const result = gateRun(1, ['--base-bin', base], { ...env, PERF_TEST_HEAD_IR: '1000000' });
  assert.match(result.stdout, /FAIL est ms/);
  const row = result.row();
  const expected = (row.wuPer60 / 60) * device.msPerWorkUnit + (row.irHead / game.ticks / 1e6) * device.msPerMIr;
  assert.equal(row.estMs, expected);
});

test('invalid configuration, stale engine baselines, and CI updates are errors', (t) => {
  const { budgets, game, gateRun } = run(t);

  game.maxWu = 1;
  assert.match(gateRun(2).stderr, /unknown key games\[0\]\.maxWu/);
  delete game.maxWu;

  budgets.engine = 'quickjs-ng 0.0.1';
  assert.match(gateRun(2).stderr, /re-baseline with --update/);
  budgets.engine = engine;

  assert.match(gateRun(2, ['--update'], { CI: 'true' }).stderr, /--update is local only/);
});
