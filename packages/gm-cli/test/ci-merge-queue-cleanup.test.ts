import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { cancelAbandoned, parseBranches } from '../../../.github/scripts/cancel-abandoned-queue-runs.mjs';
import queue from './fixtures/merge-queue.json' with { type: 'json' };

// The queue as GitHub answered it while five pull requests were being tested, one on top of the other.
const branches = (without: number[] = []) =>
  parseBranches(
    queue.branches.filter((line) => !without.some((pull) => line.includes(`/pr-${pull}-`))).join('\n') + '\n',
  );

async function cleanUp(...looks: (() => Map<string, string>)[]) {
  const cancelled: number[] = [];
  const wait = vi.fn(async () => {});
  await cancelAbandoned({
    listRuns: async () => queue.runs,
    listBranches: async () => looks.shift()!(),
    cancel: async (id: number) => void cancelled.push(id),
    wait,
    log: () => {},
  });
  return { cancelled, wait };
}

it('cancels nothing while every queue run still has its branch', async () => {
  const { cancelled, wait } = await cleanUp(branches);
  expect(cancelled).toEqual([]);
  expect(wait).not.toHaveBeenCalled();
});

it('cancels the unfinished runs of a queue that was rebuilt without them', async () => {
  // #5273 left the queue: it and the two that were tested on top of it lose their branches.
  const rebuilt = () => branches([5273, 5288, 5293]);
  expect((await cleanUp(rebuilt, rebuilt)).cancelled).toEqual([53258608405, 53258211862, 53257686840]);
});

it('cancels a run whose branch now holds another commit', async () => {
  const moved = () =>
    new Map([...branches()].map(([branch, sha]) => [branch, branch.includes('pr-5293-') ? 'f'.repeat(40) : sha]));
  expect((await cleanUp(moved, moved)).cancelled).toEqual([53258608405]);
});

it('keeps a run whose branch is there at the second look, and all runs when the branches cannot be read', async () => {
  expect((await cleanUp(() => branches([5293]), branches)).cancelled).toEqual([]);
  const cancel = vi.fn(async () => {});
  await expect(
    cancelAbandoned({
      listRuns: async () => queue.runs,
      listBranches: async () => {
        throw new Error('no answer');
      },
      cancel,
      wait: async () => {},
    }),
  ).rejects.toThrow('no answer');
  expect(cancel).not.toHaveBeenCalled();
});

it('runs from main on a runner the abandoned runs cannot hold, with no secret of its own', () => {
  const text = readFileSync(new URL('../../../.github/workflows/merge-queue-cleanup.yml', import.meta.url), 'utf8');
  const workflow = parse(text);
  expect(Object.keys(workflow.on)).toEqual(['merge_group', 'delete']);
  expect(workflow.permissions).toEqual({ actions: 'write', contents: 'read' });
  expect(workflow.concurrency).toBeUndefined();
  expect(workflow.jobs.cancel.concurrency).toBe('merge-queue-cleanup');
  expect(workflow.jobs.cancel['runs-on']).toBe('ubuntu-24.04');
  expect(workflow.jobs.cancel.steps[0].with.ref).toBe('main');
  expect(text).not.toContain('secrets.');
});
