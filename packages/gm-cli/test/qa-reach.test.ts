import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReachRun } from '@ogm/gm-verify';

import { gm, tempDir } from './helpers.js';

const runChild = vi.hoisted(() => vi.fn());
vi.mock('../src/commands/capture/shell.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/capture/shell.js')>()),
  runChild,
}));
vi.mock('../src/commands/run/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/run/index.js')>()),
  niceCapture: () => {},
}));
vi.mock('@ogm/gm-verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release: () => {} }),
}));

const roots: string[] = [];

function builtGame(manifest: Record<string, unknown> = { controlBindings: { Enter: 'confirm' } }): string {
  const root = tempDir('gm-qa-reach-');
  roots.push(root);
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'design'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Game</title>');
  writeFileSync(join(dist, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(dist, 'design', 'design.json'), '{}');
  return dist;
}

const run = (way: ReachRun['way'], verdict: ReachRun['verdict'] = 'pass', silent: string[] = []): ReachRun => ({
  way,
  verdict,
  reason: `${verdict} for the test`,
  answered: {},
  silent,
  stills: [],
  seconds: 3,
});

type Plan = { ways: { way: string }[]; scenario?: string; software: boolean };
const plans: Plan[] = [];
/** The next browser run writes these results and ends with this code. */
function runnerWrites(runs: ReachRun[] | undefined, code = 0) {
  runChild.mockImplementationOnce(async (_cwd: string, args: string[]) => {
    plans.push(JSON.parse(args[2]!) as Plan);
    if (runs) writeFileSync(join(args[1]!, 'reach.json'), JSON.stringify(runs));
    return code;
  });
}

/** Runs the command on a build, with its results beside it. */
const reach = (dist: string, ...args: string[]) =>
  gm(['qa', 'reach', dist, '--out', join(dist, '..', 'shots'), ...args], { env: { GM_VERIFY_SOFTWARE_GL: '0' } });

afterEach(() => {
  runChild.mockReset();
  plans.length = 0;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('gm qa reach', () => {
  it('refuses a build without a manifest and wrong flags with exit 2', async () => {
    const dist = builtGame();
    for (const wrong of [
      ['--by', 'gamepad'],
      ['--scenario', '../bad'],
      ['--seconds', '0'],
    ])
      expect((await reach(dist, ...wrong)).code).toBe(2);
    rmSync(join(dist, 'manifest.json'));
    const missing = await reach(dist);
    expect(missing.code).toBe(2);
    expect(missing.err.join('\n')).toContain('has no manifest.json');
    expect(runChild).not.toHaveBeenCalled();
  });

  it('plays the keyboard and then touch, and passes when both did', async () => {
    const dist = builtGame();
    runnerWrites([run('keyboard'), run('touch')]);
    const result = await reach(dist, '--scenario', 'title', '--json');
    expect(result.code).toBe(0);
    expect(plans[0]).toMatchObject({ ways: [{ way: 'keyboard' }, { way: 'touch' }], scenario: 'title' });
    expect(JSON.parse(result.out[0]!)).toMatchObject({
      verdict: 'pass',
      runs: [{ way: 'keyboard' }, { way: 'touch' }],
    });
  });

  it('exits 1 on a dead screen and names the inputs that never answered', async () => {
    runnerWrites([run('keyboard', 'fail', ['confirm (Enter)', 'back (Escape)'])]);
    const result = await reach(builtGame(), '--by', 'keyboard');
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain('never answered or never on screen: confirm (Enter), back (Escape)');
  });

  it('exits 75 when the build names no keys, also when touch passed', async () => {
    const dist = builtGame({});
    expect((await reach(dist, '--by', 'keyboard')).code).toBe(75);
    expect(runChild).not.toHaveBeenCalled();
    runnerWrites([run('touch')]);
    const both = await reach(dist);
    expect(both.code).toBe(75);
    expect(plans[0]!.ways.map(({ way }) => way)).toEqual(['touch']);
    const saved = JSON.parse(readFileSync(join(dist, '..', 'shots', 'reach.json'), 'utf8')) as ReachRun[];
    expect(saved.map(({ way, verdict }) => [way, verdict])).toEqual([
      ['keyboard', 'inconclusive'],
      ['touch', 'pass'],
    ]);
  });

  it('exits 75 when the runner crashed, or ran out of time after the first way', async () => {
    const dist = builtGame();
    runnerWrites(undefined, 1);
    const crashed = await reach(dist, '--by', 'keyboard');
    expect(crashed.code).toBe(75);
    expect(crashed.out[0]).toContain('exited with 1');
    runnerWrites([run('keyboard')], 3);
    const late = await reach(dist);
    expect(late.code).toBe(75);
    expect(late.out.join('\n')).toContain('timed out');
  });

  it('plays again with SwiftShader when a GPU screenshot stalled', async () => {
    runnerWrites(undefined, 42);
    runnerWrites([run('keyboard')]);
    expect((await reach(builtGame(), '--by', 'keyboard')).code).toBe(0);
    expect(plans.map(({ software }) => software)).toEqual([false, true]);
  });
});
