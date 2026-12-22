import { expect, it, vi } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import type { ActivityEntry } from './ActivityViews';
import { activityWithPlan, plannedEntries } from './activity-order';
import { workerBucket } from './useActivityGames';

it('uses one row per numbered ticket and keeps the live status and action over a stale plan', () => {
  const parsed = parseBuildOrder({
    contract: 'aiur.build_order',
    contract_version: 1,
    build_order_id: 'roads',
    title: 'Roads',
    generated_at: '2026-12-01T00:00:00Z',
    sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
    progress: { status: 'known', total: 3, done: 1 },
    epics: [],
    features: [],
    lanes: [],
    edges: [],
    gates: [],
    waves: [
      { index: 1, label: 'Wave 1', tickets: ['resolved', 'queued'] },
      { index: 2, label: 'Wave 2', tickets: ['scheduled', 'duplicate'] },
    ],
    critical_path: { status: 'unknown' },
    tickets: [
      { id: 'resolved', number: 20, title: 'Already done', status: 'planned' },
      { id: 'queued', number: 21, title: 'Awaiting worker', status: 'open' },
      { id: 'duplicate', number: 42, title: 'Duplicate planned ticket', status: 'planned' },
      {
        id: 'scheduled',
        number: 42,
        title: 'Scheduled ticket',
        status: 'planned',
        estimate_hours: 3,
        progress_percent: 0,
      },
    ],
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  const openExisting = vi.fn();
  const publish: ActivityEntry[] = [
    {
      key: 'game:20',
      gameId: 'game',
      ticket: '20',
      title: 'Already done',
      status: 'Done',
      bucket: 'closed',
      percent: 100,
      open: openExisting,
    },
    {
      key: 'game:21',
      gameId: 'game',
      ticket: '21',
      title: 'Awaiting worker',
      status: 'Queued',
      bucket: 'next',
      queuePosition: 6,
      open: openExisting,
    },
  ];
  const openTicket = vi.fn();
  const result = activityWithPlan(publish, parsed.document, 'game', openTicket);
  expect(
    result.map(({ title, boardColumn, queuePosition, status }) => ({ title, boardColumn, queuePosition, status })),
  ).toEqual([
    { title: 'Already done', boardColumn: undefined, queuePosition: undefined, status: 'Done' },
    { title: 'Awaiting worker', boardColumn: undefined, queuePosition: 6, status: 'Queued' },
    { title: 'Scheduled ticket', boardColumn: 'backlog', queuePosition: 2, status: 'Planned' },
  ]);
  expect(result.map(({ percent }) => percent)).toEqual([100, undefined, 0]);
  result[1]?.open();
  expect(openExisting).toHaveBeenCalledOnce();
  result[2]?.open();
  expect(openTicket).toHaveBeenCalledWith('game', '42', 'Scheduled ticket');
});

it('puts planned tasks with a place in the queue first, then each game’s others as they were filed', () => {
  const task = (key: string, rest: Partial<ActivityEntry> = {}): ActivityEntry => ({
    ...{ key, gameId: 'a', title: key, bucket: 'next', status: 'Queued', open() {} },
    ...rest,
  });
  const planned = plannedEntries([
    task('newest', { ticket: '12' }),
    task('of another game', { gameId: 'b', ticket: '3' }),
    task('running', { ticket: '1', bucket: 'work' }),
    task('oldest', { ticket: '9' }),
    task('without a number'),
    task('second in the queue', { ticket: '30', queuePosition: 2 }),
    task('first in the queue', { ticket: '31', queuePosition: 1 }),
  ]);
  expect(planned.map(({ key }) => key)).toEqual([
    'first in the queue',
    'second in the queue',
    'oldest',
    'newest',
    'without a number',
    'of another game',
  ]);
});

it.each(['queued', 'todo', 'parked', 'error'])('counts a task that is %s as planned, not as working', (state) => {
  expect(workerBucket({ state })).toBe('next');
});
