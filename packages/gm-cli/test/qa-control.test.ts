import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { COMMANDS_DIR, loadCommands } from '../src/cli.js';
import type { ControlReport } from '../src/commands/qa/control.js';
import { extractCommands } from '../src/skills/lint.js';
import { gm, tempDir } from './helpers.js';

const roots: string[] = [];

function workspace(): {
  root: string;
  calls: string;
  makeBuild: (name: string, state: object) => string;
  makeCheck: (code: string) => string;
} {
  const root = tempDir('gm-qa-control-');
  roots.push(root);
  const calls = join(root, 'calls.log');
  const makeBuild = (name: string, state: object) => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'build.json'), JSON.stringify(state));
    return dir;
  };
  const makeCheck = (code: string) => {
    const script = join(root, 'check.mjs');
    writeFileSync(script, code);
    return script;
  };
  return { root, calls, makeBuild, makeCheck };
}

function readCalls(path: string): string[] {
  return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean);
}

/** A small fake check script that reads build.json and logs its call. */
const STATE_CHECK = `
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [calls, target, ...rest] = process.argv.slice(2);
const dir = target.startsWith('--dir=') ? target.slice('--dir='.length) : target;
appendFileSync(calls, dir + '\\n');
const state = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8'));
if (state.stdout) process.stdout.write(state.stdout + (rest.length ? ' ' + rest.join(' ') : '') + '\\n');
if (state.stderr) process.stderr.write(state.stderr + '\\n');
process.exit(state.exit ?? 0);
`;

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('gm qa control verdict', () => {
  it('passes without running --good when the new build passes', async () => {
    const { root, calls, makeBuild, makeCheck } = workspace();
    const next = makeBuild('new-build', { exit: 0, stdout: 'new ok' });
    const good = makeBuild('good-build', { exit: 0, stdout: 'good ok' });
    const check = makeCheck(STATE_CHECK);

    const result = await gm(
      ['qa', 'control', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
      { cwd: root },
    );
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(readCalls(calls)).toEqual([next]);
    const text = result.out.join('\n');
    expect(text).toContain('load average:');
    expect(text).toContain('new ok');
    expect(text).not.toContain('good ok');
    expect(text).toContain('pass: new build passed');
  });

  it('fails and blames the build when new fails and good passes, keeping both logs and load average', async () => {
    const { root, calls, makeBuild, makeCheck } = workspace();
    const next = makeBuild('new-build', { exit: 1, stderr: 'new build crashed on start' });
    const good = makeBuild('good-build', { exit: 0, stdout: 'good build healthy' });
    const check = makeCheck(STATE_CHECK);

    const result = await gm(
      ['qa', 'control', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
      { cwd: root },
    );
    expect(result.code).toBe(1);
    expect(readCalls(calls)).toEqual([next, good]);
    const text = result.out.join('\n');
    expect(text).toContain('load average:');
    expect(text).toContain('new build crashed on start');
    expect(text).toContain('good build healthy');
    expect(text).toContain('fail: the build is at fault');

    const json = await gm(
      ['qa', 'control', '--json', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
      { cwd: root },
    );
    expect(json.code).toBe(1);
    const report = JSON.parse(json.out[0]!) as ControlReport;
    expect(report.verdict).toBe('fail');
    expect(report.fault).toBe('build');
    expect(report.loadAverage).toHaveLength(3);
    expect(report.runs.map((run) => [run.role, run.outcome, run.exitCode])).toEqual([
      ['new', 'fail', 1],
      ['good', 'pass', 0],
    ]);
    expect(report.runs[0]!.log).toContain('new build crashed on start');
    expect(report.runs[1]!.log).toContain('good build healthy');
  });

  it('exits 75 (inconclusive) when both new and good fail, with both logs and load average', async () => {
    const { root, calls, makeBuild, makeCheck } = workspace();
    const next = makeBuild('new-build', { exit: 1, stderr: 'tap path Play>Old not found on new' });
    const good = makeBuild('good-build', { exit: 1, stderr: 'tap path Play>Old not found on good' });
    const check = makeCheck(STATE_CHECK);

    const result = await gm(
      ['qa', 'control', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
      { cwd: root },
    );
    expect(result.code).toBe(75);
    expect(readCalls(calls)).toEqual([next, good]);
    const text = result.out.join('\n');
    expect(text).toContain('load average:');
    expect(text).toContain('tap path Play>Old not found on new');
    expect(text).toContain('tap path Play>Old not found on good');
    expect(text).toContain('inconclusive: the check or the machine is at fault');
  });
});

function runBad(builds: {
  next: object;
  good: object;
  bad: object;
}): Promise<{ calls: string[]; code: number; report: ControlReport }> {
  const { root, calls, makeBuild, makeCheck } = workspace();
  const next = makeBuild('new-build', builds.next);
  const good = makeBuild('good-build', builds.good);
  const bad = makeBuild('bad-build', builds.bad);
  const check = makeCheck(STATE_CHECK);
  const args = [
    'qa',
    'control',
    '--json',
    '--build',
    next,
    '--good',
    good,
    '--bad',
    bad,
    '--',
    process.execPath,
    check,
    calls,
    '{build}',
  ];
  return gm(args, { cwd: root }).then((result) => ({
    calls: readCalls(calls).map((dir) => dir.slice(root.length + 1)),
    code: result.code,
    report: JSON.parse(result.out[0]!) as ControlReport,
  }));
}

describe('gm qa control --bad', () => {
  it('fails the check when --bad passes (proving the check catches nothing)', async () => {
    const { calls, code, report } = await runBad({
      next: { exit: 0, stdout: 'vacuous new pass' },
      good: { exit: 0, stdout: 'good untouched' },
      bad: { exit: 0, stdout: 'vacuous bad pass' },
    });
    expect(code).toBe(1);
    expect(calls).toEqual(['new-build', 'bad-build']);
    expect(report.verdict).toBe('fail');
    expect(report.fault).toBe('check');
    expect(report.reason).toContain('failure of the check');
    expect(report.runs.map((run) => run.role)).toEqual(['new', 'bad']);
    expect(report.runs[1]!.log).toContain('vacuous bad pass');
  });

  it('passes when new passes and --bad fails as expected', async () => {
    const { calls, code, report } = await runBad({
      next: { exit: 0, stdout: 'new ok' },
      good: { exit: 0, stdout: 'good untouched' },
      bad: { exit: 1, stderr: 'known fault caught' },
    });
    expect(code).toBe(0);
    expect(calls).toEqual(['new-build', 'bad-build']);
    expect(report.verdict).toBe('pass');
    expect(report.fault).toBe('none');
  });

  it('fails the check when new fails, good passes, and --bad still passes', async () => {
    const { calls, code, report } = await runBad({
      next: { exit: 1, stderr: 'new fail' },
      good: { exit: 0, stdout: 'good pass' },
      bad: { exit: 0, stdout: 'bad pass' },
    });
    expect(code).toBe(1);
    expect(calls).toEqual(['new-build', 'good-build', 'bad-build']);
    expect(report.verdict).toBe('fail');
    expect(report.fault).toBe('check');
  });

  it('blames the build when new fails, good passes, and --bad fails as expected', async () => {
    const { calls, code, report } = await runBad({
      next: { exit: 1, stderr: 'new fail' },
      good: { exit: 0, stdout: 'good pass' },
      bad: { exit: 1, stderr: 'bad fail' },
    });
    expect(code).toBe(1);
    expect(calls).toEqual(['new-build', 'good-build', 'bad-build']);
    expect(report.verdict).toBe('fail');
    expect(report.fault).toBe('build');
  });

  it.each([75, 3, 124])('stays inconclusive (exit 75) when --bad hits exit %s', async (badExit) => {
    const { calls, code, report } = await runBad({
      next: { exit: 0, stdout: 'new ok' },
      good: { exit: 0, stdout: 'good untouched' },
      bad: { exit: badExit, stderr: `bad host log ${badExit}` },
    });
    expect(code).toBe(75);
    expect(calls).toEqual(['new-build', 'bad-build']);
    expect(report.verdict).toBe('inconclusive');
    expect(report.runs[1]!.log).toContain(`bad host log ${badExit}`);
  });
});

describe('gm qa control inconclusive exits', () => {
  it.each([
    ['exit 75', 75, 'exited 75'],
    ['gm timeout (exit 3)', 3, 'timed out (exit 3)'],
    ['timeout(1) (exit 124)', 124, 'timed out (exit 124)'],
  ])('stays inconclusive (exit 75) without running --good when new hits %s', async (_label, exitCode, detail) => {
    const { root, calls, makeBuild, makeCheck } = workspace();
    const next = makeBuild('new-build', { exit: exitCode, stderr: `host issue ${exitCode}` });
    const good = makeBuild('good-build', { exit: 0, stdout: 'good untouched' });
    const check = makeCheck(STATE_CHECK);

    const result = await gm(
      ['qa', 'control', '--json', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
      { cwd: root },
    );
    expect(result.code).toBe(75);
    expect(readCalls(calls)).toEqual([next]);
    const report = JSON.parse(result.out[0]!) as ControlReport;
    expect(report.verdict).toBe('inconclusive');
    expect(report.reason).toContain(detail);
    expect(report.loadAverage).toHaveLength(3);
    expect(report.runs[0]!.log).toContain(`host issue ${exitCode}`);
  });

  it.each([75, 3, 124])(
    'stays inconclusive (exit 75) with both logs when good hits exit %s after new fails',
    async (goodExit) => {
      const { root, calls, makeBuild, makeCheck } = workspace();
      const next = makeBuild('new-build', { exit: 1, stderr: 'new red log' });
      const good = makeBuild('good-build', { exit: goodExit, stderr: `good host log ${goodExit}` });
      const check = makeCheck(STATE_CHECK);

      const result = await gm(
        ['qa', 'control', '--json', '--build', next, '--good', good, '--', process.execPath, check, calls, '{build}'],
        { cwd: root },
      );
      expect(result.code).toBe(75);
      expect(readCalls(calls)).toEqual([next, good]);
      const report = JSON.parse(result.out[0]!) as ControlReport;
      expect(report.verdict).toBe('inconclusive');
      expect(report.runs[0]!.log).toContain('new red log');
      expect(report.runs[1]!.log).toContain(`good host log ${goodExit}`);
    },
  );
});

describe('gm qa control usage', () => {
  it('substitutes {build} inside flags and passes child flags after -- untouched', async () => {
    const { root, calls, makeBuild, makeCheck } = workspace();
    const next = makeBuild('new-build', { exit: 0, stdout: 'checked' });
    const good = makeBuild('good-build', { exit: 0 });
    const check = makeCheck(STATE_CHECK);

    const result = await gm(
      [
        'qa',
        'control',
        '--json',
        '--build',
        next,
        '--good',
        good,
        '--',
        process.execPath,
        check,
        calls,
        '--dir={build}',
        '--all-modes',
      ],
      { cwd: root },
    );
    expect(result.code).toBe(0);
    const report = JSON.parse(result.out[0]!) as ControlReport;
    expect(report.runs[0]!.log).toContain('checked --all-modes');
  });

  it('refuses missing required flags, missing {build}, or extra unknown options', async () => {
    expect((await gm(['qa', 'control', '--build', 'a', '--', 'echo', '{build}'])).code).toBe(2);
    expect((await gm(['qa', 'control', '--good', 'b', '--', 'echo', '{build}'])).code).toBe(2);
    expect((await gm(['qa', 'control', '--build', 'a', '--good', 'b'])).code).toBe(2);
    expect((await gm(['qa', 'control', '--build', 'a', '--good', 'b', '--', 'echo', 'no-placeholder'])).code).toBe(2);
    expect(
      (await gm(['qa', 'control', '--build', 'a', '--good', 'b', '--timeout', '10', '--', 'echo', '{build}'])).code,
    ).toBe(2);
  });
});

describe('gm-qa control run page', () => {
  const skillPath = fileURLToPath(new URL('../../../skills/gm-qa/references/control-run.md', import.meta.url));

  it('stays under 100 lines and names only registered gm commands', async () => {
    const text = readFileSync(skillPath, 'utf8');
    const lines = text.trimEnd().split('\n');
    expect(lines.length).toBeLessThan(100);
    expect(text).toContain('gm qa control');
    const registry = await loadCommands(COMMANDS_DIR);
    const named = extractCommands(text).map((cmd) => cmd.replace(/^gm /, ''));
    expect(named).toContain('qa control');
    expect(named.filter((name) => !registry.has(name))).toEqual([]);
  });
});
