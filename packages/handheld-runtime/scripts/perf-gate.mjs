#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { encodeReplay, parseReplayText } from './replay.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const readme = 'packages/handheld-runtime/perf/README.md';
const commandTimeoutMs = 180_000;
const usage =
  'Usage: node scripts/perf-gate.mjs [--bin path] [--base-bin path] [--budgets path] ' +
  '[--only id,...] [--runs n] [--device id] [--update] [--json path]';

const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isNumber = (value) => Number.isFinite(value) && value >= 0;
const isCounter = (value) => Number.isSafeInteger(value) && value >= 0;
const nullable = (check) => (value) => value === null || check(value);
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const isSha = (value) => isText(value) && /^[0-9a-f]{40}$/u.test(value);
const optionalGameFields = ['args', 'replay'];

function validateObject(value, fields, label, optional = []) {
  if (!isObject(value)) throw new Error(`${label} must be an object`);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) throw new Error(`unknown key ${label ? label + '.' : ''}${key}`);
  }
  for (const [key, check] of Object.entries(fields)) {
    if (optional.includes(key) && !Object.hasOwn(value, key)) continue;
    if (!check(value[key])) throw new Error(`invalid ${label ? label + '.' : ''}${key}`);
  }
}

function validateBudgets(config) {
  validateObject(
    config,
    {
      version: (value) => value === 1,
      engine: isText,
      irTolerancePct: isNumber,
      devices: isObject,
      games: (value) => Array.isArray(value) && value.length > 0,
    },
    '',
  );
  for (const [id, device] of Object.entries(config.devices)) {
    validateObject(
      device,
      {
        msPerWorkUnit: nullable(isNumber),
        msPerMIr: nullable(isNumber),
        frameBudgetMs: (value) => isNumber(value) && value > 0,
        calibratedAt: nullable(isText),
        calibratedBy: nullable(isText),
        source: isText,
      },
      `devices.${id}`,
    );
  }

  const ids = new Set();
  for (const [index, game] of config.games.entries()) {
    const label = `games[${index}]`;
    validateObject(
      game,
      {
        id: isText,
        bundle: isText,
        replay: isText,
        args: (value) =>
          Array.isArray(value) &&
          value.every((arg) => isText(arg) && !['--ticks', '--replay', '--quiet', '--version'].includes(arg)),
        ticks: (value) => isCounter(value) && value > 0 && value <= 0xffff_ffff && value % 60 === 0,
        maxWorkUnitsPer60: isCounter,
        maxBootWorkUnits: isCounter,
        measured: (value) => value === null || isObject(value),
      },
      label,
      optionalGameFields,
    );
    if (ids.has(game.id)) throw new Error(`duplicate game id ${game.id}`);
    ids.add(game.id);
    if (game.measured !== null) {
      validateObject(
        game.measured,
        {
          maxWorkUnitsPer60: isCounter,
          bootWorkUnits: isCounter,
          irPerTick: nullable(isNumber),
          at: isSha,
        },
        `${label}.measured`,
      );
    }
  }
}

function run(command, args, label) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: commandTimeoutMs,
    killSignal: 'SIGKILL',
  });
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${label} timed out after ${commandTimeoutMs / 1000}s`);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const tail = result.stderr.trim().split(/\r?\n/u).slice(-20).join('\n');
    throw new Error(`${label} exited ${result.status ?? result.signal}${tail ? ': ' + tail : ''}`);
  }
  return result;
}

function engineOf(bin) {
  const { stdout } = run(bin, ['--version'], 'ogmrt --version');
  const engine = /^ogmrt \S+ (quickjs-ng \S+)$/mu.exec(stdout)?.[1];
  if (!engine) throw new Error(`cannot read QuickJS engine from ${bin} --version`);
  return engine;
}

function prepareGame(game, scratch, index) {
  const bundle = resolve(root, game.bundle);
  if (!statSync(bundle, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${game.id}: missing bundle ${game.bundle}`);
  }
  const args = [bundle, '--ticks', String(game.ticks), '--quiet', ...(game.args ?? [])];
  if (game.replay) {
    let replay = resolve(root, game.replay);
    if (!statSync(replay, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`${game.id}: missing replay ${game.replay}`);
    }
    if (extname(replay) === '.txt') {
      const contents = encodeReplay(parseReplayText(readFileSync(replay, 'utf8')));
      replay = join(scratch, `replay-${index}.bin`);
      writeFileSync(replay, contents);
    }
    args.push('--replay', replay);
  }
  return args;
}

function readSummary(stdout, ticks) {
  const summary = /^summary ticks=(\d+) boot_work_units=(\d+) work_units=(\d+) max_wu_per60=(\d+) heap_peak_kb=\d+$/gmu;
  const values = [...stdout.matchAll(summary)].at(-1)?.slice(1).map(Number);
  if (!values?.every(isCounter)) throw new Error('missing or invalid ogmrt summary');
  if (values[0] !== ticks) throw new Error(`ogmrt ran ${values[0]}/${ticks} ticks`);
  const [, boot, work, wuPer60] = values;
  return { boot, work, wuPer60 };
}

function profile(bin, args, ticks) {
  const { stdout, stderr } = run(
    'setarch',
    ['-R', 'valgrind', '--tool=callgrind', '--callgrind-out-file=/dev/null', bin, ...args],
    'callgrind',
  );
  readSummary(stdout, ticks);
  const collected = [...stderr.matchAll(/^==\d+==\s+Collected\s*:\s*(\d+)\s*$/gmu)].at(-1);
  const count = Number(collected?.[1]);
  if (!isCounter(count) || count === 0) throw new Error('missing or invalid callgrind Ir count');
  return count;
}

function missingProfiler() {
  for (const tool of ['valgrind', 'setarch']) {
    const { error } = spawnSync(tool, ['--version'], { timeout: commandTimeoutMs, killSignal: 'SIGKILL' });
    if (error?.code === 'ENOENT') return `skipped: ${tool} not installed`;
    if (error) throw error;
  }
  return null;
}

function median(samples) {
  samples.sort((left, right) => left - right);
  const lower = Math.floor((samples.length - 1) / 2);
  const upper = Math.floor(samples.length / 2);
  return samples[lower] + (samples[upper] - samples[lower]) / 2;
}

function checkGame(game, args, options) {
  const { bin, baseBin, runs, profileHead, irSkip, updating, device, irTolerancePct } = options;
  const row = {
    id: game.id,
    wuPer60: null,
    budget: game.maxWorkUnitsPer60,
    boot: null,
    irHead: null,
    irBase: null,
    irDeltaPct: null,
    estMs: null,
    reasons: [],
  };
  if (irSkip) row.irStatus = irSkip;

  try {
    const baseline = readSummary(run(bin, args, 'ogmrt').stdout, game.ticks);
    row.boot = baseline.boot;
    row.wuPer60 = baseline.wuPer60;
    for (let sample = 1; sample < runs; sample++) {
      const next = readSummary(run(bin, args, 'ogmrt').stdout, game.ticks);
      if (next.boot !== baseline.boot || next.work !== baseline.work || next.wuPer60 !== baseline.wuPer60) {
        throw new Error(`nondeterministic work units on run ${sample + 1}`);
      }
    }

    if (!updating && row.wuPer60 > row.budget) row.reasons.push(`wu/60 ${row.wuPer60} > ${row.budget}`);
    if (!updating && row.boot > game.maxBootWorkUnits) {
      row.reasons.push(`boot ${row.boot} > ${game.maxBootWorkUnits}`);
    }

    if (profileHead && !irSkip) {
      const head = [];
      const base = [];
      for (let sample = 0; sample < runs; sample++) {
        head.push(profile(bin, args, game.ticks));
        if (baseBin) base.push(profile(baseBin, args, game.ticks));
      }
      row.irHead = median(head);
      if (baseBin) {
        row.irBase = median(base);
        row.irDeltaPct = ((row.irHead - row.irBase) * 100) / row.irBase;
        if (row.irDeltaPct > irTolerancePct) {
          row.reasons.push(`Ir ${formatDelta(row.irDeltaPct)} > ${irTolerancePct}%`);
        }
      }
    }

    const { msPerWorkUnit, msPerMIr, frameBudgetMs } = device;
    if (msPerWorkUnit !== null && msPerMIr !== null && (msPerMIr === 0 || row.irHead !== null)) {
      const megaIrPerTick = (row.irHead ?? 0) / game.ticks / 1e6;
      row.estMs = (row.wuPer60 / 60) * msPerWorkUnit + megaIrPerTick * msPerMIr;
      if (row.estMs > frameBudgetMs) {
        row.reasons.push(`est ms ${row.estMs.toFixed(2)} > ${frameBudgetMs}`);
      }
    }
  } catch (error) {
    row.reasons.push(error.message);
  }
  row.ok = row.reasons.length === 0;
  return row;
}

function formatDelta(delta) {
  return `${delta >= 0 ? '+' : ''}${delta.toFixed(2)}%`;
}

function printReport(rows, games, deviceId, device) {
  const columns = [
    'game',
    'wu/60',
    'budget',
    'boot',
    'Ir/tick(head)',
    'Ir Δ vs base',
    `est ms (${deviceId})`,
    'result',
  ];
  const lines = rows.map((row, index) => [
    row.id,
    row.wuPer60 ?? '—',
    row.budget,
    row.boot ?? '—',
    row.irHead === null ? '—' : `${(row.irHead / games[index].ticks / 1e6).toFixed(2)}M`,
    row.irStatus ?? (row.irDeltaPct === null ? '—' : formatDelta(row.irDeltaPct)),
    row.estMs?.toFixed(2) ??
      (device.msPerWorkUnit === null || device.msPerMIr === null ? 'n/a (uncalibrated)' : 'n/a (Ir unavailable)'),
    row.ok ? 'ok' : `FAIL ${row.reasons.join('; ')}`,
  ]);
  const widths = columns.map((column, i) => Math.max(column.length, ...lines.map((line) => String(line[i]).length)));
  for (const line of [columns, ...lines]) {
    console.log(
      line
        .map((cell, i) => String(cell).padEnd(widths[i]))
        .join('  ')
        .trimEnd(),
    );
  }
}

function updateBudgets(path, original, config, engine, games, rows) {
  const at = run('git', ['rev-parse', 'HEAD'], 'git rev-parse HEAD').stdout.trim();
  for (const [index, game] of games.entries()) {
    const row = rows[index];
    game.measured = {
      maxWorkUnitsPer60: row.wuPer60,
      bootWorkUnits: row.boot,
      irPerTick: row.irHead === null ? null : row.irHead / game.ticks,
      at,
    };
    game.maxWorkUnitsPer60 = Math.ceil(row.wuPer60 * 1.25);
    game.maxBootWorkUnits = Math.ceil(row.boot * 1.25) + 2;
  }
  config.engine = engine;
  validateBudgets(config);

  const lock = `${path}.lock`;
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`budget update locked by ${lock}`);
    throw error;
  }
  try {
    const pending = join(lock, 'budgets.json');
    writeFileSync(pending, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    chmodSync(pending, statSync(path).mode & 0o777);
    if (!readFileSync(path).equals(original)) throw new Error('budgets changed during measurement; rerun --update');
    renameSync(pending, path);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function checkReportTarget(
  reportPath,
  budgetPath,
  reportFile = statSync(reportPath, { bigint: true, throwIfNoEntry: false }),
) {
  const budgetFile = statSync(budgetPath, { bigint: true, throwIfNoEntry: false });
  if (
    resolve(reportPath) === budgetPath ||
    (budgetFile && reportFile && budgetFile.dev === reportFile.dev && budgetFile.ino === reportFile.ino)
  ) {
    throw new Error('--json must differ from --budgets');
  }
}

function writeReport(reportPath, budgetPath, report) {
  // Check the opened file because the report path can change during measurement.
  const fd = openSync(reportPath, constants.O_WRONLY | constants.O_CREAT);
  try {
    const reportFile = fstatSync(fd, { bigint: true });
    checkReportTarget(reportPath, budgetPath, reportFile);
    if (reportFile.isFile()) ftruncateSync(fd, 0);
    writeFileSync(fd, JSON.stringify(report, null, 2) + '\n');
  } finally {
    closeSync(fd);
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      bin: { type: 'string', default: join(root, 'build/x86/ogmrt') },
      'base-bin': { type: 'string' },
      budgets: { type: 'string', default: join(root, 'perf/budgets.json') },
      only: { type: 'string' },
      runs: { type: 'string', default: '1' },
      device: { type: 'string', default: 'miyoo-mini-flip' },
      update: { type: 'boolean' },
      json: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }

  const runs = Number(values.runs);
  if (!isCounter(runs) || runs < 1) throw new Error('--runs must be a positive integer');
  if (values.update && process.env.CI === 'true') throw new Error('--update is local only');

  let path;
  let original;
  let config;
  try {
    path = realpathSync(values.budgets);
    original = readFileSync(path);
    config = JSON.parse(original.toString('utf8'));
    validateBudgets(config);
  } catch (error) {
    throw new Error(`budgets.json: ${error.message}`);
  }

  if (values.json) checkReportTarget(values.json, path);
  if (!Object.hasOwn(config.devices, values.device)) throw new Error(`unknown device ${values.device}`);
  const device = config.devices[values.device];
  const selected = values.only?.split(',');
  for (const id of selected ?? []) {
    if (!config.games.some((game) => game.id === id)) throw new Error(`unknown game ${id}`);
  }
  const games = config.games.filter((game) => !selected || selected.includes(game.id));

  const bin = resolve(values.bin);
  const baseBin = values['base-bin'] === undefined ? undefined : resolve(values['base-bin']);
  const engine = engineOf(bin);
  if (config.engine !== engine && (!values.update || selected)) {
    throw new Error(
      `budgets were recorded with ${config.engine}; binary is ${engine}; re-baseline with --update in the bump PR`,
    );
  }
  const profileHead = Boolean(baseBin) || (device.msPerWorkUnit !== null && device.msPerMIr > 0);
  const irSkip = profileHead ? missingProfiler() : null;
  const options = {
    bin,
    baseBin,
    runs,
    profileHead,
    irSkip,
    device,
    updating: values.update,
    irTolerancePct: config.irTolerancePct,
  };

  const scratch = mkdtempSync(join(tmpdir(), 'ogm-perf-'));
  try {
    const args = games.map((game, index) => prepareGame(game, scratch, index));
    const rows = games.map((game, index) => checkGame(game, args[index], options));
    const ok = rows.every((row) => row.ok);
    printReport(rows, games, values.device, device);
    if (values.json) writeReport(values.json, path, { games: rows, device: values.device, ok });
    if (!ok) {
      console.error(`See ${readme} for budget and calibration details.`);
      return 1;
    }
    if (values.update) updateBudgets(path, original, config, engine, games, rows);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`perf-gate: ${error.message}\n${usage}`);
  process.exitCode = 2;
}
