import { createWorkEventLog } from '@ogm/builder';
import { expect, it } from 'vitest';

import { recordReport } from '../../src/worker-progress/reports.js';
import { AT, setup, type Issue } from './work-view-fixture.js';

// #5195: a worker that tells no step still shows that it is at work.
const issues: Record<number, Issue> = {
  3: { title: 'Building', labels: ['game:blobs', 'agent:in-progress'] },
  4: { title: 'To be changed', labels: ['game:blobs', 'agent:rework'] },
  5: { title: 'Waiting', labels: ['game:blobs', 'agent:ci-wait'] },
};
const ref = { repo: 'fixture/shared', issue: 3 };
const report = (percent: number) => ({ percent, reason: 'left: review', agent: 'worker' });
type Row = { percent: number | null; source: string; old?: boolean; activeAt?: string };
const rows = async (get: Awaited<ReturnType<typeof setup>>['get']) =>
  (await get('/workers?activity=1')).body.workers as Row[];

const AFTER = '2026-12-19T00:05:00.000Z';
const quiet = async () => {
  const world = await setup(issues);
  for (const issue of [3, 4, 5])
    createWorkEventLog(world.deps.db, () => new Date(AT)).record({ ...ref, issue }, 'ticket.started');
  return world;
};

it('says when the worker was last active while nobody has told its step lately', async () => {
  const { get, deps } = await quiet();
  deps.registry.workerActiveAt = async () => AFTER;
  const [building, rework, waiting] = await rows(get);
  expect(building).toMatchObject({ percent: null, activeAt: AFTER });
  expect(rework).not.toHaveProperty('activeAt');
  expect(waiting).not.toHaveProperty('activeAt');

  recordReport(deps.db, ref, report(30), new Date(Date.now() - 31 * 60_000));
  expect((await rows(get))[0]).toMatchObject({ percent: 30, old: true, activeAt: AFTER });
  recordReport(deps.db, ref, report(40));
  expect((await rows(get))[0]).not.toHaveProperty('activeAt');
});

it('counts a worker that went silent before anyone read its ticket, and asks only for Activity', async () => {
  const { get, deps } = await setup(issues);
  const launched = { launchedAt: '2026-12-18T23:00:00.000Z' };
  createWorkEventLog(deps.db, () => new Date(AT)).record(ref, 'ticket.started', launched);
  const asked: number[] = [];
  deps.registry.workerActiveAt = async ({ issue }) => (asked.push(issue), '2026-12-18T23:20:00.000Z');
  expect((await get('/workers')).body.workers[0]).not.toHaveProperty('activeAt');
  expect(asked).toEqual([]);
  expect((await rows(get))[0]).toMatchObject({ activeAt: '2026-12-18T23:20:00.000Z' });
  expect(asked).toEqual([3]);
});

it('leaves out the log of an earlier run, and one it cannot read', async () => {
  const { get, deps } = await quiet();
  deps.registry.workerActiveAt = async () => '2026-12-18T23:59:00.000Z';
  expect((await rows(get))[0]).not.toHaveProperty('activeAt');
  deps.registry.workerActiveAt = async () => undefined;
  expect((await rows(get))[0]).not.toHaveProperty('activeAt');
  deps.registry.workerActiveAt = async () => {
    throw new Error('unreadable');
  };
  expect((await rows(get))[0]).toMatchObject({ source: 'unknown' });
});
