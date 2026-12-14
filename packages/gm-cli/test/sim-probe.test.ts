import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

const state = vi.hoisted(() => ({ sim: [] as Record<string, unknown>[], run: [] as Record<string, unknown>[] }));
vi.mock('@ogm/gm-verify', async (original) => {
  const real = await original<typeof import('@ogm/gm-verify')>();
  return {
    ...real,
    simulate: async (options: Record<string, unknown>) => {
      state.sim.push(options);
      return {
        csv: 'sim.csv',
        plot: 'sim.svg',
        ticks: 600,
        plotted: ['deaths', 'rewards'],
        pacing: {
          seconds: 10,
          deaths: 4,
          attempts: 2,
          deathsPerAttempt: 2,
          rewards: 5,
          rewardGaps: [2, 2, 2, 2, 2],
          meanRewardGap: 2,
          longestRewardGap: 2,
          missing: [],
        },
        unchecked: ['scenario started'],
      };
    },
    runVerify: async (options: Record<string, unknown>) => {
      state.run.push(options);
      return {
        report: { verdict: 'pass', renderer: 'test', frames: [], probeTrace: 'probe-trace.csv' },
        reportPath: join(options.outDir as string, 'report.json'),
      };
    },
  };
});

beforeEach(() => {
  state.sim.length = 0;
  state.run.length = 0;
});

function builtGame(): string {
  const root = tempDir('gm-sim-');
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist/index.html'), '<canvas></canvas>');
  return root;
}

it('gm sim runs the scenario seeded for the given seconds and prints the pacing', async () => {
  const root = builtGame();
  const result = await gm(
    ['sim', '.', '--scenario', 'arena', '--seconds', '10', '--seed', '3', '--probe', 'deaths, rewards'],
    {
      cwd: root,
    },
  );
  expect(result.code).toBe(0);
  expect(state.sim[0]).toMatchObject({
    scenario: 'arena',
    seed: 3,
    seconds: 10,
    probes: ['deaths', 'rewards'],
    outDir: join(root, 'shots/sim'),
  });
  expect(result.out).toContain('deaths per attempt: 2');
  expect(result.out).toContain('seconds between rewards: mean 2, longest 2');
  expect(result.out).toContain('unchecked: scenario started');
});

it('gm sim refuses a bad scenario, seed or missing build', async () => {
  const root = builtGame();
  expect((await gm(['sim', '.', '--scenario', 'Bad Name'], { cwd: root })).code).not.toBe(0);
  expect((await gm(['sim', '.', '--seed', '-1'], { cwd: root })).code).not.toBe(0);
  expect((await gm(['sim', 'missing'], { cwd: root })).code).not.toBe(0);
  expect(state.sim).toHaveLength(0);
});

it('gm run passes --scenario, --seed and --probe-trace to the capture', async () => {
  const root = builtGame();
  const result = await gm(
    ['run', '--frame', 'bare', '--scenario', 'boss/phase-2', '--seed', '7', '--probe-trace', '5s'],
    {
      cwd: root,
    },
  );
  expect(result.code).toBe(0);
  expect(state.run[0]).toMatchObject({ scenario: 'boss/phase-2', seed: 7, probeTrace: 5 });
  expect((await gm(['run', '--probe-trace', 'forever'], { cwd: root })).code).not.toBe(0);
  expect((await gm(['run', '--frame', 'app', '--scenario', 'arena'], { cwd: root })).code).not.toBe(0);
});

it('gm qa playtest and gm qa drive check the probe, scenario and round-trip flags', async () => {
  const root = builtGame();
  writeFileSync(
    join(root, 'gm.manifest.json'),
    JSON.stringify({ modes: [{ id: 'solo', label: 'Solo', tap: 'Play' }] }),
  );
  const playtest = (...flags: string[]) => gm(['qa', 'playtest', '.', ...flags], { cwd: root });
  expect((await playtest('--probe', 'speed')).err.join('\n')).toContain('--probe must be feel');
  expect((await playtest('--scenario', 'arena', '--mode', 'solo')).err.join('\n')).toContain(
    '--scenario replaces the modes',
  );
  expect((await playtest('--scenario', 'Not A Name')).err.join('\n')).toContain('--scenario must be');
  const drive = await gm(['qa', 'drive', '--url', 'http://127.0.0.1:1/', '--save-round-trip'], { cwd: root });
  expect(drive.err.join('\n')).toContain('--save-round-trip requires --app');
});
