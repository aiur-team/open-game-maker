import { projectDetail } from '@aiur/ticket-details/detail';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { CONVERSATION, shownTaskDetail, ticketDetailReader, ticketKey, ticketSources } from './ticket-details-adapter';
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
  // Every answer of today's API is like this one.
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
  ['unanswered', read({}, true), 'unavailable'],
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

const project = vi.fn(projectDetail);
beforeEach(() => {
  project.mockReset().mockImplementation(projectDetail);
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '1');
});
afterEach(() => vi.unstubAllEnvs());

it.each([undefined, '', '0', 'yes'])('leaves the present answer alone while the switch is %s', (value) => {
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', value);
  const present = read({});
  expect(shownTaskDetail(task, present, project)).toBe(present);
  expect(project).not.toHaveBeenCalled();
});

it.each([
  ['nothing is read', read()],
  ['access is refused', read(undefined, true, true)],
  ['the generation is not known', read({ generation: undefined })],
])('leaves the present answer alone when %s', (_when, present) => {
  expect(shownTaskDetail(task, present, project)).toBe(present);
  expect(project).not.toHaveBeenCalled();
});

it('leaves the present answer alone when the package fails or refuses the key', () => {
  const present = read({});
  project.mockReturnValueOnce('invalid').mockImplementationOnce(() => {
    throw new Error('broken');
  });
  expect(shownTaskDetail(task, present, project)).toBe(present);
  expect(shownTaskDetail(task, present, project)).toBe(present);
});

it('adds the package’s reading beside the present answer', () => {
  const present = read({});
  const { aiur, ...rest } = shownTaskDetail(task, present, project);
  expect(rest).toEqual(present);
  expect(aiur).toMatchObject({ key, lifecycle: { status: 'current', value: { state: 'Active' } } });
});
