import { spawnSync } from 'node:child_process';
import { linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';

const gate = fileURLToPath(new URL('../scripts/perf-gate.mjs', import.meta.url));
const budgets = readFileSync(new URL('../perf/budgets.json', import.meta.url), 'utf8');

function scratchDirectory() {
  const path = mkdtempSync(join(tmpdir(), 'ogmrt-perf-test-'));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function runGate(args: string[], env?: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [gate, ...args], {
    encoding: 'utf8',
    env,
    timeout: 5_000,
  });
  expect(result.error).toBeUndefined();
  return result;
}

function writeCommand(path: string, script: string) {
  writeFileSync(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

function measurementFixture(scratch: string, beforeSummary = '') {
  const config = JSON.parse(budgets);
  const budgetPath = join(scratch, 'budgets.json');
  const bin = join(scratch, 'ogmrt');
  writeCommand(
    bin,
    String.raw`if [ "$1" = --version ]; then
  printf '%s\n' 'ogmrt 0.1.0 ${config.engine}'
else
  ${beforeSummary}
  printf 'summary ticks=%s boot_work_units=2 work_units=10 max_wu_per60=10 heap_peak_kb=1\n' "$3"
fi`,
  );
  return { bin, budgetPath, config };
}

it.each([
  ['symlink', symlinkSync],
  ['hard link', linkSync],
] as const)('rejects a report path that is a %s to the budget file', (_, link) => {
  const scratch = scratchDirectory();
  const budgetPath = join(scratch, 'budgets.json');
  const reportPath = join(scratch, 'report.json');
  writeFileSync(budgetPath, budgets);
  link(budgetPath, reportPath);

  const result = runGate(['--budgets', budgetPath, '--json', reportPath, '--bin', join(scratch, 'unused-ogmrt')]);

  expect(result.status).toBe(2);
  expect(result.stderr).toContain('--json must differ from --budgets');
  expect(readFileSync(budgetPath, 'utf8')).toBe(budgets);
});

it.each([
  ['symbolic', 'ln -s'],
  ['hard', 'ln'],
])('preserves budgets when a %s report link appears during measurement', (_, command) => {
  const scratch = scratchDirectory();
  const { bin, budgetPath } = measurementFixture(
    scratch,
    `${command} "$PERF_TEST_BUDGETS" "$PERF_TEST_REPORT" || exit "$?"`,
  );
  const reportPath = join(scratch, 'report.json');
  writeFileSync(budgetPath, budgets);

  // eslint-disable-next-line no-restricted-properties -- the stub uses ln from the runner's PATH
  const env = { ...process.env, PERF_TEST_BUDGETS: budgetPath, PERF_TEST_REPORT: reportPath };
  const result = runGate(['--budgets', budgetPath, '--json', reportPath, '--bin', bin, '--only', 'perf-work'], env);

  expect(readFileSync(budgetPath, 'utf8')).toBe(budgets);
  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(result.stderr).toContain('--json must differ from --budgets');
});

it('updates the budget file through a symbolic link', () => {
  const scratch = scratchDirectory();
  const { bin, budgetPath, config } = measurementFixture(scratch);
  const alias = join(scratch, 'alias.json');
  writeFileSync(budgetPath, JSON.stringify(config), { mode: 0o600 });
  symlinkSync(budgetPath, alias);

  // eslint-disable-next-line no-restricted-properties -- exercise the local update with Git on the runner's PATH
  const env = { ...process.env, CI: '' };
  const result = runGate(['--budgets', alias, '--bin', bin, '--only', 'perf-work', '--update'], env);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(lstatSync(alias).isSymbolicLink()).toBe(true);
  expect(lstatSync(budgetPath).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(budgetPath, 'utf8')).games).toContainEqual(
    expect.objectContaining({ id: 'perf-work', maxWorkUnitsPer60: 13, maxBootWorkUnits: 5 }),
  );
});

it('preserves a budget edit made during measurement', () => {
  const scratch = scratchDirectory();
  const { bin, budgetPath, config } = measurementFixture(
    scratch,
    'cp "$PERF_TEST_EDIT" "$PERF_TEST_BUDGETS" || exit "$?"',
  );
  const editedPath = join(scratch, 'edited.json');
  writeFileSync(budgetPath, JSON.stringify(config));
  const otherGame = config.games.find((game: { id: string }) => game.id !== 'perf-work');
  otherGame.maxBootWorkUnits += 1;
  const edited = JSON.stringify(config);
  writeFileSync(editedPath, edited);

  // eslint-disable-next-line no-restricted-properties -- exercise the local update with Git on the runner's PATH
  const env = { ...process.env, CI: '', PERF_TEST_EDIT: editedPath, PERF_TEST_BUDGETS: budgetPath };
  const result = runGate(['--budgets', budgetPath, '--bin', bin, '--only', 'perf-work', '--update'], env);

  expect(result.status, result.stdout + result.stderr).toBe(2);
  expect(result.stderr).toContain('budgets changed during measurement');
  expect(readFileSync(budgetPath, 'utf8')).toBe(edited);
});

it('accepts instruction growth exactly at the configured tolerance', () => {
  const scratch = scratchDirectory();
  const { bin, budgetPath, config } = measurementFixture(scratch);
  config.irTolerancePct = 7;
  writeFileSync(budgetPath, JSON.stringify(config));
  const baseBin = join(scratch, 'base-ogmrt');
  symlinkSync(bin, baseBin);
  writeCommand(join(scratch, 'setarch'), 'if [ "$1" = --version ]; then exit 0; fi\nshift\nexec "$@"');
  writeCommand(
    join(scratch, 'valgrind'),
    String.raw`if [ "$1" = --version ]; then exit 0; fi
shift 2
"$@" || exit "$?"
case "$1" in
  */base-ogmrt) ir=1000000 ;;
  *) ir=1070000 ;;
esac
printf '==42== Collected : %s\n' "$ir" >&2`,
  );

  const result = runGate(['--budgets', budgetPath, '--bin', bin, '--base-bin', baseBin, '--only', 'perf-work'], {
    PATH: scratch,
  });

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('+7.00%');
});
