import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TicketDetailView } from './TicketDetail';
import { shownTaskDetail, ticketFacts } from './ticket-details-adapter';

const task = { gameId: 'g', ticket: '12' };
const view: TicketDetailView = {
  ticket: '12',
  title: 'Fix doors',
  status: 'working',
  phase: null,
  running: true,
  activity: null,
  summary: null,
  issueUrl: 'https://github.com/owner/blobs/issues/12',
  pr: { number: 14, url: 'https://github.com/owner/blobs/pull/14', state: 'open', ci: null },
  media: [],
  mediaPending: 0,
  timeline: [],
};
const read = (data?: Partial<TicketDetailView>, failed = false, refused = false) => ({
  data: data && { ...view, ...data },
  failed,
  refused,
  retry: () => undefined,
});

it('names a task by its project, repository and ticket, and leaves the generation it is not told unknown', () => {
  expect(ticketFacts(task, read({})).key).toEqual({
    project: 'g',
    repository: 'owner/blobs',
    ticket: '12',
    generation: undefined,
  });
  expect(ticketFacts({ ...task, gameId: 'h' }, read({})).key.project).toBe('h');
});

it.each([null, 'https://github.com/owner/blobs/issues/13', 'https://example.com/owner/blobs/issues/12'])(
  'does not guess the repository from %s',
  (issueUrl) => expect(ticketFacts(task, read({ issueUrl })).key.repository).toBeUndefined(),
);

it.each([
  ['before the first answer', read(), 'unknown', false],
  ['after an answer', read({}), 'allowed', false],
  ['while the connection is lost', read({}, true), 'allowed', true],
  ['when nothing was ever read', read(undefined, true), 'unknown', true],
  ['once refused', read(undefined, true, true), 'refused', true],
])('tells access from a lost connection %s', (_when, detail, access, stale) => {
  expect(ticketFacts(task, detail)).toMatchObject({ access, stale });
});

it('keeps closed, merged and playable apart, and never calls a closed ticket playable', () => {
  const facts = (over: Partial<TicketDetailView>) => {
    const { closed, merged, playable } = ticketFacts(task, read(over));
    return { closed, merged, playable };
  };
  const merged = { ...view.pr!, state: 'merged' };
  expect(facts({})).toEqual({ closed: false, merged: false, playable: undefined });
  expect(facts({ status: 'done', pr: null })).toEqual({ closed: true, merged: undefined, playable: undefined });
  expect(facts({ status: 'done', pr: merged })).toEqual({ closed: true, merged: true, playable: undefined });
  expect(facts({ status: 'unknown', pr: null })).toEqual({ closed: undefined, merged: undefined, playable: undefined });
  expect(ticketFacts(task, read())).toMatchObject({ closed: undefined, merged: undefined, playable: undefined });
});

it('says whether earlier messages exist only once the history was read', () => {
  const history = { messages: [{ id: 'log:3', text: 'Line 3' }], hasOlder: false };
  expect(ticketFacts(task, read({})).history).toBeUndefined();
  expect(ticketFacts(task, read({}), history).history).toEqual({ entries: history.messages, earlier: false });
});

const present = read({});
const computed = { data: { ...view, title: 'From the package' }, failed: false };
/** A package that could name the task, as the present reads cannot yet. */
const reader = vi.fn(() => computed as typeof computed | undefined);
beforeEach(() => {
  reader.mockReset().mockReturnValue(computed);
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', '1');
});
afterEach(() => vi.unstubAllEnvs());

it.each([undefined, '', '0', 'yes'])('shows the present view while the switch is %s', (value) => {
  vi.stubEnv('VITE_AIUR_TICKET_DETAILS', value);
  expect(shownTaskDetail(task, present, undefined, reader)).toBe(present);
  expect(reader).not.toHaveBeenCalled();
});

it('shows the present view without the package, when it fails and when it has no answer', () => {
  expect(shownTaskDetail(task, present)).toBe(present);
  reader.mockReturnValue(undefined);
  expect(shownTaskDetail(task, present, undefined, reader)).toBe(present);
  reader.mockImplementation(() => {
    throw new Error('broken');
  });
  expect(shownTaskDetail(task, present, undefined, reader)).toBe(present);
});

it('shows what the package computed, and never once access is taken away', () => {
  expect(shownTaskDetail(task, present, undefined, reader)).toEqual({ ...present, ...computed });
  const refused = read(undefined, true, true);
  expect(shownTaskDetail(task, refused, undefined, reader)).toBe(refused);
});
