import { expect, it, vi } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import type { ActivityEntry } from './ActivityViews';
import { activityWithPlan } from './activity-order';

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
    edges: [
      { kind: 'depends_on', from: 'scheduled', to: 'queued', state: 'blocking' },
      { kind: 'depends_on', from: 'queued', to: 'resolved', state: 'cleared' },
    ],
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
  expect(result.map(({ note }) => note)).toEqual([undefined, undefined, 'Waits on Awaiting worker']);
  result[1]?.open();
  expect(openExisting).toHaveBeenCalledOnce();
  result[2]?.open();
  expect(openTicket).toHaveBeenCalledWith('game', '42', 'Scheduled ticket');
});
