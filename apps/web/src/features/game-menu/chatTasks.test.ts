import { expect, it } from 'vitest';
import type { MemberJob } from '@ogm/contracts/browser';
import { buildChatJob } from '../build-chat/test-fixtures';
import type { PastTicket } from '../worker-builds/usePastTickets';
import type { WorkerBuild } from '../worker-builds/worker-build';
import { chatTasks } from './chatTasks';

const worker = (ticket: string, over: Partial<WorkerBuild> = {}): WorkerBuild => ({
  ...{ ticket, title: `Task ${ticket}`, percent: 40, etaSeconds: null },
  ...over,
});
const past = (gameId: string, ticket: string, jobId?: string): PastTicket => ({
  ...{ gameId, ticket, title: ticket, outcome: 'Completed', closedAt: '2027-01-01T00:00:00Z', url: '', jobId },
});
const job = (id: string, aiurIssueNumber: number | null, over: Partial<MemberJob> = {}): MemberJob => ({
  ...buildChatJob(),
  ...{ id, gameId: 'g_1', aiurIssueNumber, state: 'running' },
  ...over,
});
const group = (input: Partial<Parameters<typeof chatTasks>[0]>, ...jobs: MemberJob[]) => {
  const { fromChat, rest } = chatTasks({
    ...{ gameId: 'g_1', workers: [], past: [] },
    turns: jobs.map(({ id }) => ({ id: `turn_${id}`, jobId: id })),
    jobs: new Map(jobs.map((item) => [item.id, item])),
    ...input,
  });
  const ids = (tasks: typeof rest) => [
    ...tasks.workers.map(({ ticket }) => ticket),
    ...tasks.past.map(({ ticket }) => `past ${ticket}`),
  ];
  return { fromChat: ids(fromChat), rest: ids(rest) };
};

it('keeps the tasks this chat started apart from the rest of the game', () => {
  expect(
    group(
      { workers: [worker('g_1:7'), worker('g_1:8')], past: [past('g_1', '5', 'j_5'), past('g_1', '6')] },
      job('j_7', 7),
      job('j_5', 5, { state: 'done' }),
    ),
  ).toEqual({ fromChat: ['g_1:7', 'past 5'], rest: ['g_1:8', 'past 6'] });
});

it('leaves out the tasks of another game, also one with the same number', () => {
  expect(
    group(
      { workers: [worker('g_2:7'), worker('core:7'), worker('g_1:7')], past: [past('g_2', '5')] },
      job('j_7', 7),
      job('j_9', 9, { gameId: 'g_2' }),
    ),
  ).toEqual({ fromChat: ['g_1:7'], rest: [] });
});

it('shows a started task before it has a ticket, and not once it has ended', () => {
  expect(group({}, job('j_new', null, { state: 'queued' }), job('j_old', null, { state: 'failed' }))).toEqual({
    fromChat: ['g_1:j_new'],
    rest: [],
  });
});

it('shows a request while it is filed as a ticket, and then only the row the list has', () => {
  const turn = (state: string, number: number | null) => ({
    ...{ id: 'turn_1', jobId: null, ticket: { state, number }, proposal: { plan: { title: 'A cave' } } },
  });
  expect(group({ turns: [turn('filing', null)] })).toEqual({ fromChat: ['g_1:turn_1'], rest: [] });
  expect(group({ turns: [turn('working', 7)], workers: [worker('g_1:7')] })).toEqual({ fromChat: ['g_1:7'], rest: [] });
  expect(group({ turns: [turn('working', 7)], past: [past('g_1', '7')] })).toEqual({ fromChat: ['past 7'], rest: [] });
});

it('puts a pull request with the task it works on, not with the one that has its number', () => {
  const pull = (number: string, ticket: string) =>
    worker(`g_1:${number}`, { listed: { kind: 'pull', gameTitle: 'Game', opens: { ticket, title: '' } } });
  expect(group({ workers: [pull('20', '7'), pull('7', '8')] }, job('j_7', 7))).toEqual({
    fromChat: ['g_1:20', 'g_1:7'],
    rest: ['g_1:7'],
  });
});
