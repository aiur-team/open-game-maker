import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { INPUT_CASE_IDS, type InputResult } from '@ogm/gm-verify';

import { gm, tempDir } from './helpers.js';

const runChild = vi.hoisted(() => vi.fn());
const busy = vi.hoisted(() => ({ reason: undefined as string | undefined }));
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
  hostTooBusy: () => busy.reason,
}));

const roots: string[] = [];
const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: 'fine' }));

function builtGame(): string {
  const root = tempDir('gm-qa-inputs-');
  roots.push(root);
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'design'), { recursive: true });
  for (const file of ['index.html', 'manifest.json', 'design/design.json']) writeFileSync(join(dist, file), '{}');
  return dist;
}

/** Runs the command; the browser run leaves these results, or none, and ends with this code. */
async function inputs(results: InputResult[] | undefined, code = 0, ...args: string[]) {
  const dist = builtGame();
  runChild.mockImplementationOnce(async (_cwd: string, given: string[]) => {
    if (results) writeFileSync(join(given[1]!, 'inputs.json'), JSON.stringify(results));
    return code;
  });
  return gm(['qa', 'inputs', dist, '--out', join(dist, '..', 'shots'), ...args]);
}

afterEach(() => {
  runChild.mockReset();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('passes only with a pass for every way of playing', async () => {
  expect((await inputs(passes())).code).toBe(0);
});

it('fails with the reason of each way that failed', async () => {
  const failed = passes().map((one) =>
    one.id === 'mouse' ? { ...one, verdict: 'fail' as const, reason: 'deaf' } : one,
  );
  const run = await inputs(failed);
  expect(run.code).toBe(1);
  expect(run.out).toContain('fail mouse: deaf');
});

/* Half a run, a crash or a chosen part of it must not look like a pass to the agent that asked. */
it('is no pass when some of it did not run', async () => {
  expect((await inputs(passes().slice(0, 3))).code).toBe(75);
  expect((await inputs(undefined, 1)).code).toBe(75);
  expect((await inputs(passes().slice(0, 2), 0, '--only', 'touch-tablet-webkit')).code).toBe(75);
});

it('does not start on a busy host, and says why', async () => {
  busy.reason = 'the host is busy: load 47';
  const run = await inputs(passes());
  busy.reason = undefined;
  expect([run.code, run.err.join()]).toEqual([75, expect.stringContaining('load 47')]);
  expect(runChild).not.toHaveBeenCalled();
});

it('refuses a way that does not exist', async () => {
  expect((await inputs(passes(), 0, '--only', 'moues')).code).toBe(2);
});
