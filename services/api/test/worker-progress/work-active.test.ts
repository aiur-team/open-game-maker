import { expect, it, vi } from 'vitest';

import { recordReport } from '../../src/worker-progress/reports.js';
import { AT, setup, type Issue } from './work-view-fixture.js';

// #5195: a worker that tells no step still shows that it is at work.
const issues: Record<number, Issue> = {
  3: { title: 'Building', labels: ['game:blobs', 'agent:in-progress'] },
  5: { title: 'Waiting', labels: ['game:blobs', 'agent:ci-wait'] },
};
const ref = { repo: 'fixture/shared', issue: 3 };
const report = (percent: number) => ({ percent, reason: 'left: review', agent: 'worker' });
type Row = { percent: number | null; source: string; old?: boolean; activeAt?: string };
const rows = async (get: Awaited<ReturnType<typeof setup>>['get']) =>
  (await get('/workers?activity=1')).body.workers as Row[];

it('says when the worker was last active while nobody has told its step lately', async () => {
  const { get, deps } = await setup(issues);
  deps.registry.workerActiveAt = vi.fn(async (): Promise<string | undefined> => AT);
  const [building, waiting] = await rows(get);
  expect(building).toMatchObject({ percent: null, activeAt: AT });
  expect(waiting).not.toHaveProperty('activeAt');

  recordReport(deps.db, ref, report(30), new Date(Date.now() - 31 * 60_000));
  expect((await rows(get))[0]).toMatchObject({ percent: 30, old: true, activeAt: AT });
  recordReport(deps.db, ref, report(40));
  expect((await rows(get))[0]).not.toHaveProperty('activeAt');
});

it('lists the task all the same when its last activity is not known', async () => {
  const { get, deps } = await setup(issues);
  deps.registry.workerActiveAt = async () => undefined;
  expect((await rows(get))[0]).not.toHaveProperty('activeAt');
  deps.registry.workerActiveAt = async () => {
    throw new Error('unreadable');
  };
  expect((await rows(get))[0]).toMatchObject({ source: 'unknown' });
});
