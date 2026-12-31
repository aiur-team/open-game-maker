import { TicketDetailController, type DetailReader } from '@aiur/ticket-details/controller';
import { projectDetail } from '@aiur/ticket-details/detail';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { CONVERSATION, ticketDetailReader, ticketKey, ticketSources } from './ticket-details-adapter';
import type { TicketDetailView } from './TicketDetail';

const task = { gameId: 'g', ticket: '12' };
const view: TicketDetailView = {
  ticket: '12',
  version: 'v1',
  generation: '1',
  title: 'Fix doors',
  status: 'working',
  phase: null,
  running: true,
  activity: null,
  summary: null,
  issueUrl: 'https://github.com/owner/blobs/issues/12',
  pr: { number: 14, url: 'https://github.com/owner/blobs/pull/14', state: 'merged', ci: 'passed' },
  media: [],
  mediaPending: 0,
  timeline: [],
};
const key = { project: 'g', repository: 'owner/blobs', ticket: '12', generation: '1' };
const read = (data?: Partial<TicketDetailView>, failed = false, refused = false) => ({
  data: data && { ...view, ...data },
  failed,
  refused,
  readAt: 1_000,
  retry: () => undefined,
});
const signal = new AbortController().signal;

it('names a task only when its project, repository, ticket and generation are all known', () => {
  expect(ticketKey(task, view)).toEqual(key);
  expect(ticketKey(task, undefined)).toBeUndefined();
  expect(ticketKey(task, { ...view, generation: undefined })).toBeUndefined();
  for (const issueUrl of [
    null,
    'https://github.com/owner/blobs/issues/13',
    'https://example.com/owner/blobs/issues/12',
  ])
    expect(ticketKey(task, { ...view, issueUrl })).toBeUndefined();
});

it.each([
  ['working', true, { state: 'Active' }],
  ['queued', false, { state: 'Open' }],
  ['waiting_on_creator', false, { state: 'Open' }],
  // Closed, with a merged pull request: still no word that players have it.
  ['done', false, { state: 'Done', delivery: 'unknown' }],
])('tells the package that a %s task is no more than that', (status, running, value) => {
  const detail = projectDetail(key, 3_000, ticketSources(key, { ...view, status, running }, 1_000));
  if (detail === 'invalid') throw new Error('invalid');
  expect(detail.lifecycle).toMatchObject({ status: 'current', checkedAgoMs: 2_000, value });
  for (const name of ['pull', 'checks', 'review', 'holds', 'steps', 'attempt', 'claim'] as const)
    expect(detail[name]).toEqual({ status: 'unknown' });
});

it.each([{ status: 'unknown' }, { version: undefined }])('leaves the state out when it is not known: %o', (over) => {
  expect(ticketSources(key, { ...view, ...over }, 1_000)).toEqual({});
});

it.each([
  ['refused', read(undefined, true, true), 'denied'],
  // What was read stays, with the time it was read.
  ['read before the connection was lost', read({}, true), 'read'],
  ['not read yet', read(), 'unavailable'],
  ['without a generation', read({ generation: undefined }), 'unavailable'],
  ['answered', read({}), 'read'],
])('answers the package for a task that is %s', async (_what, detail, status) => {
  const reader = ticketDetailReader(() => ({ task, detail, revision: 1 }), vi.fn());
  expect((await reader.read(key, signal)).status).toBe(status);
});

it.each<[string, () => Promise<never>, string]>([
  ['401', () => Promise.reject(new ApiError(401, { error: 'unauthorized' })), 'denied'],
  ['403', () => Promise.reject(new ApiError(403, { error: 'forbidden' })), 'denied'],
  // The chat asks the same person to confirm a missing sign-in, and keeps what it shows meanwhile.
  ['a sign-in to confirm', () => Promise.reject(new ApiError(401, { error: 'fresh_sign_in_required' })), 'unavailable'],
  ['503', () => Promise.reject(new ApiError(503, {})), 'unavailable'],
  ['a lost connection', () => Promise.reject(new TypeError('Failed to fetch')), 'unavailable'],
])('answers the package for an earlier page after %s', async (_what, page, status) => {
  const reader = ticketDetailReader(() => ({ task, detail: read({}), revision: 1 }), page);
  expect(await reader.earlier(key, CONVERSATION, 'b', signal)).toEqual({ status });
});

it('does not hand over a page without ids, which the package cannot hold', async () => {
  const page = { messages: [{ text: 'Old shape' }], workerUnavailable: false };
  const reader = ticketDetailReader(
    () => ({ task, detail: read({}), page, revision: 1 }),
    async () => page,
  );
  expect(await reader.read(key, signal)).toMatchObject({ status: 'read', history: {} });
  expect(await reader.earlier(key, CONVERSATION, 'b', signal)).toEqual({ status: 'unavailable' });
});

const line = (n: number) => ({ id: `l${n}`, text: `Line ${n}` });
const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => line(from + n));
const chat = (from: number, to: number, access_generation = 'a') => ({
  messages: lines(from, to),
  older: from > 1 ? `before-${from}` : undefined,
  workerUnavailable: false,
  access_generation,
});
/** The conversation route over lines 1 to `last`. */
const route = (last: number, grant = 'a') =>
  vi.fn(async (cursor: string, _signal: AbortSignal, limit = 60) => {
    const end = Number(cursor.replace('before-', '')) - 1;
    expect(end).toBeLessThanOrEqual(last);
    return chat(Math.max(1, end - limit + 1), end, grant);
  });
const ids = (from: number, to: number) => lines(from, to).map(({ id }) => id);
const readFrom = async (earlier: ReturnType<typeof route>, shown: string[], oldest?: string) => {
  const reader = ticketDetailReader(
    () => ({ task, detail: read({}), page: chat(442, 501), revision: 2, shown }),
    earlier,
  );
  const answer = await reader.read(key, signal, (source, grant, attempt) =>
    source === CONVERSATION && grant === 'a' && attempt === null ? oldest : undefined,
  );
  if (answer.status !== 'read') throw new Error(answer.status);
  const { entries, cursor, gap } = answer.history[CONVERSATION]!;
  return { ids: entries.map(({ id }) => id), cursor, gap, grant: answer.historyGrant };
};

it('reads again exactly the lines from the reader’s oldest one to now', async () => {
  const earlier = route(501);
  expect(await readFrom(earlier, ids(101, 500), 'l101')).toEqual({
    ids: ids(101, 501),
    cursor: 'before-101',
    gap: false,
    grant: 'a',
  });
  expect(earlier.mock.calls.map(([, , limit]) => limit)).toEqual([200, 141]);
});

it.each([
  ['nobody scrolled back', route(501), undefined, false],
  ['the access changed on the way', route(501, 'b'), 'l101', true],
  ['the line is gone', route(501), 'taken-back', true],
])('gives the newest page when %s, with a gap if lines went missing', async (_when, earlier, oldest, gap) => {
  expect(await readFrom(earlier, ids(101, 500), oldest)).toMatchObject({ ids: ids(442, 501), gap });
});

// OGM's route names no attempt, so this one asks the package directly.
it('the package refuses an earlier page with a visible id of another attempt', async () => {
  const entry = (id: string, attempt: string) => ({ id, attempt, atMs: 1, text: 'Same words' });
  const reader: DetailReader = {
    read: async () => ({
      status: 'read',
      key,
      revision: 1,
      historyGrant: 'a',
      sources: {},
      history: { run: { entries: [entry('l2', '2')], cursor: 'b', gap: false } },
    }),
    earlier: async (_key, source, asked) => ({
      status: 'read',
      key,
      source,
      asked,
      revision: 1,
      historyGrant: 'a',
      entries: [entry('l1', '1'), entry('l2', '1')],
      cursor: null,
      gap: false,
    }),
  };
  const controller = new TicketDetailController(reader, () => undefined);
  controller.open(key);
  await vi.waitFor(() => expect(controller.state.status).toBe('ready'));
  expect(await controller.loadEarlier('run')).toBe(false);
  expect(controller.state.history.run).toEqual({ entries: [entry('l2', '2')], cursor: 'b', gap: true });
});
