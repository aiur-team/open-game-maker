import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { CommandReviewEntry } from '@ogm/contracts';
import type { AnsweredCommand, SentReview, SessionAnsweredCommand } from '../worker-builds/useAnsweredReviews';
import type { PastTicket } from '../worker-builds/usePastTickets';
import type { Ticket } from './useTaskImages';
import { NeedsYou } from './NeedsYou';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

/* Kevin 2026-12-22, on the requests inside the editor: "Keep only the active requests and the active test tasks open, but
   give the user a button … so that they can expand the list to include finished tasks." */

const answered = vi.hoisted(() => ({
  savedCommands: [] as AnsweredCommand[],
  sessionAnsweredCommands: [] as SessionAnsweredCommand[],
}));
const pictures = vi.hoisted(() => ({ asked: [] as string[] }));
vi.mock('../worker-builds/useAnsweredReviews', async (original) => ({
  ...(await original<typeof import('../worker-builds/useAnsweredReviews')>()),
  useAnsweredReviews: () => answered,
}));
vi.mock('./useTaskImages', () => ({
  useTaskImages: (tickets: Ticket[]) => {
    pictures.asked.push(...tickets.map(({ gameId, ticket }) => `${gameId}:${ticket}`));
    return new Map();
  },
}));
vi.mock('../worker-builds/TicketConversation', () => ({
  TicketConversation: ({ ticket }: { ticket: { gameId?: string; ticket: string; title: string } }) => (
    <div role="dialog" aria-label={ticket.title}>
      {ticket.gameId ?? 'core'}:{ticket.ticket}
    </div>
  ),
}));

beforeEach(() => {
  answered.savedCommands = [];
  answered.sessionAnsweredCommands = [];
  pictures.asked = [];
});

const saved = (id: string, more: Partial<CommandReviewEntry> = {}): AnsweredCommand => ({
  id,
  gameId: 'g1',
  review: {
    id,
    game_id: 'g1',
    ticket: '7',
    job_id: null,
    title: 'Castle',
    question: `Question ${id}`,
    decision_id: id,
    command_id: id,
    option_id: 'a',
    likes: [{ option_id: 'a', label: 'Crates' }],
    dislikes: [],
    notes: null,
    at: '2026-12-20T00:00:00Z',
    ...more,
  } as CommandReviewEntry,
});
/** The same answer as this browser remembers it, with the whole choice. */
const sent = (id: string, labels: Record<string, string>, review: Partial<SentReview>): SessionAnsweredCommand => ({
  at: '2026-12-20T00:00:00Z',
  command: {
    game_id: 'g1',
    game_title: 'Helm',
    ticket: '7',
    job_id: null,
    title: 'Castle',
    command_id: id,
    decision_id: id,
    version: 1,
    question: `Question ${id}`,
    blocking: false,
    pick: 'many',
    options: Object.entries(labels).map(([option, label]) => ({ id: option, label })),
    opened_at: '2026-12-19T00:00:00Z',
  } as SessionAnsweredCommand['command'],
  review: { likes: ['a'], dislikes: [], optionId: 'a', ...review },
});
const finished = (ticket: string, title: string, outcome = 'Completed', gameId = 'g1'): PastTicket => ({
  gameId,
  ticket,
  title,
  outcome,
  closedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
  url: 'https://github.example/issue',
});
const worker = (ticket: string, title: string, percent: number, last?: string) => ({
  ticket: `g1:${ticket}`,
  title,
  percent,
  etaSeconds: null,
  last,
});
const review = (ticket: string, question: string, gameId = 'g1') => ({
  kind: 'round' as const,
  gameId,
  round: { id: `${gameId}-${ticket}`, ticket, question, media: [] },
});

function show(props: Partial<Parameters<typeof NeedsYou>[0]> = {}) {
  render(
    <NeedsYou
      workers={[]}
      reviews={[]}
      commands={[]}
      targets={[]}
      decisions={[]}
      directCommands={[]}
      sessions={[]}
      scopeContext={{ gameId: 'g1' }}
      gameTitles={
        new Map([
          ['g1', 'Helm'],
          ['g2', 'Cellar'],
        ])
      }
      readOnlyReviewGames={[]}
      error={false}
      incomplete={false}
      creatorId="owner"
      onQuestions={vi.fn()}
      {...props}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Requests, /u }));
}
const section = (name: string) =>
  within(within(screen.getByRole('dialog', { name: 'Tasks' })).getByRole('region', { name }));

it('opens a game’s list on its active requests and tasks, with each kind of finished one behind its button', () => {
  answered.savedCommands = [saved('old', { at: '2026-12-01T00:00:00Z' }), saved('new', { at: '2026-12-21T00:00:00Z' })];
  show({
    reviews: [review('1', 'Which road?')],
    workers: [worker('2', 'Fix door angles', 40, 'Turning the hinges')],
    pastTasks: [finished('3', 'Paint the gate')],
  });
  const requests = section('Requests');
  expect(requests.getByRole('heading', { name: 'Requests 1' })).toBeVisible();
  expect(requests.getByRole('button', { name: /^Which road\?/u })).toBeVisible();
  expect(screen.queryByText(/^Question /u)).toBeNull();
  const tasks = section('Tasks');
  expect(tasks.getByRole('heading', { name: 'Tasks 1' })).toBeVisible();
  expect(tasks.getByRole('button', { name: /^Fix door angles/u })).toHaveTextContent('Turning the hinges');
  expect(screen.queryByText('Paint the gate')).toBeNull();

  fireEvent.click(requests.getByRole('button', { name: 'Past Requests 2' }));
  // In line underneath the active ones, newest first.
  expect(
    within(requests.getByRole('group', { name: 'Past Requests' }))
      .getAllByRole('button')
      .map((row) => row.getAttribute('aria-label')),
  ).toEqual(['Open past request: Question new', 'Open past request: Question old']);
  expect(screen.queryByText('Paint the gate')).toBeNull();
  fireEvent.click(tasks.getByRole('button', { name: 'Past Tasks 1' }));
  const past = within(tasks.getByRole('group', { name: 'Past Tasks' }));
  expect(past.getByRole('button', { name: /^Paint the gate/u })).toHaveTextContent('Done');
});

// Kevin 2026-12-22: "make sure to keep the back of the full list highlighted with that orange … clear that the orange
// ticket list is actionable to the user". Finished rows and tasks need nothing from the creator.
it('marks only the requests that wait on the creator', () => {
  answered.savedCommands = [saved('old')];
  show({ reviews: [review('1', 'Which road?')], workers: [worker('2', 'Fix door angles', 40)] });
  fireEvent.click(screen.getByRole('button', { name: 'Past Requests 1' }));
  const list = (name: string | RegExp) => screen.getByRole('button', { name }).closest('.task-rows');
  expect(list(/^Which road\?/u)).toHaveClass('attention');
  expect(list('Open past request: Question old')).not.toHaveClass('attention');
  expect(list(/^Fix door angles/u)).not.toHaveClass('attention');
});

// The saved answer names one option; the answer sent from here names all of it (#3247 round 4: "Which things should you
// interact with?" showed a thumb instead of "Crates and barrels").
it.each([
  [
    'every option picked',
    { a: 'Crates', b: 'Barrels' },
    { likes: ['a', 'b'], choice: 'Picked Crates, Barrels' },
    'Crates, Barrels',
  ],
  ['the words behind a letter', { a: 'A' }, { choice: 'Picked Crates and barrels' }, 'Crates and barrels'],
])('names %s on a past request', (_case, labels, choice, name) => {
  const likes = Object.entries(labels as Record<string, string>).map(([option_id, label]) => ({ option_id, label }));
  answered.savedCommands = [saved('things', { likes })];
  answered.sessionAnsweredCommands = [sent('things', labels as Record<string, string>, choice)];
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Past Requests 1' }));
  const row = screen.getByRole('button', { name: 'Open past request: Question things' });
  expect(row).toHaveTextContent(name);
  expect(within(row).queryByRole('img', { name: 'Thumbs up' })).toBeNull();
});

// The approved board has the round beside the age. A saved answer alone doesn't know it, and a wrong one is worse than none.
it('says which round a past request was when a round names it', () => {
  answered.savedCommands = [saved('hall'), saved('gate')];
  show({ gameRounds: [{ id: 'r1', ticket: '7', round: 3, question: null, media: [], commandIds: ['hall'] }] });
  fireEvent.click(screen.getByRole('button', { name: 'Past Requests 2' }));
  const row = (id: string) => screen.getByRole('button', { name: `Open past request: Question ${id}` });
  expect(row('hall')).toHaveTextContent(/Round 3 · /u);
  expect(row('gate')).not.toHaveTextContent('Round');
});

it('opens a past request in place, then the chat of the task it was asked on', () => {
  answered.savedCommands = [saved('old')];
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Past Requests 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open past request: Question old' }));
  const past = within(screen.getByRole('group', { name: 'Past Requests' }));
  expect(past.queryByRole('button', { name: 'Open past request: Question old' })).toBeNull();
  fireEvent.click(past.getByRole('button', { name: /chat/iu }));
  expect(screen.getByRole('dialog', { name: 'Castle' })).toHaveTextContent('g1:7');
  fireEvent.click(past.getByRole('button', { name: 'Collapse' }));
  expect(past.getByRole('button', { name: 'Open past request: Question old' })).toBeVisible();
});

// AppTaskScopes.dc.html, of which Kevin said on 2026-12-23: "The list item portion of this is correct".
it('lists every game’s waiting requests as one orange list, each game named above its own', () => {
  answered.savedCommands = [saved('old')];
  show({
    scopeContext: undefined,
    reviews: [review('1', 'Which road?'), review('5', 'Which cave?', 'g2')],
  });
  const requests = section('Requests');
  expect(requests.getByRole('heading', { name: 'Requests 2' })).toBeVisible();
  const list = requests.getByRole('button', { name: /^Which road\?/u }).closest('.task-rows');
  expect(list).toHaveClass('attention');
  expect(list).toHaveTextContent(/^Helm.*Which road\?.*Cellar.*Which cave\?/u);
  fireEvent.click(requests.getByRole('button', { name: 'Past Requests 1' }));
  // Past rows from different games name theirs.
  expect(requests.getByRole('button', { name: 'Open past request: Question old' })).toHaveTextContent('Helm');
});

it('says so when nothing waits across the games, and still offers the past ones', () => {
  answered.savedCommands = [saved('old')];
  show({ scopeContext: undefined });
  expect(screen.getByText('No requests across your games')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Past Requests 1' })).toBeVisible();
});

it('says what each unfinished task is doing', () => {
  const states = { 'in-progress': 'Working', queued: 'Queued', 'ci-wait': 'Waiting for checks', error: 'Stopped' };
  show({
    workers: Object.keys(states).map((state, index) => ({ ...worker(`${index}`, `Task ${state}`, 20), state })),
  });
  for (const [state, words] of Object.entries(states))
    expect(section('Tasks').getByRole('button', { name: new RegExp(`^Task ${state}`, 'u') })).toHaveTextContent(words);
});

it('files a task as past once it is done, and never twice', () => {
  show({
    reviews: [review('4', 'Is the tower right?')],
    workers: [
      worker('2', 'Fix door angles', 100, 'Merged'),
      // Built, but its request still waits on the creator.
      worker('4', 'Raise the tower', 100),
    ],
    // The same task, read from the list of closed ones.
    pastTasks: [finished('2', 'Fix door angles'), finished('9', 'Old bridge', 'Cancelled')],
  });
  const tasks = section('Tasks');
  expect(tasks.getByRole('heading', { name: 'Tasks 1' })).toBeVisible();
  expect(tasks.getByRole('button', { name: /^Raise the tower/u })).toBeVisible();
  fireEvent.click(tasks.getByRole('button', { name: 'Past Tasks 2' }));
  const past = within(tasks.getByRole('group', { name: 'Past Tasks' }));
  expect(past.getByRole('button', { name: /^Fix door angles/u })).toHaveTextContent('Merged');
  // A task closed without finishing is not called done, and claims no progress.
  const cancelled = past.getByRole('button', { name: /^Old bridge/u });
  expect(cancelled).toHaveTextContent('Cancelled');
  expect(cancelled).toHaveTextContent('3h');
  expect(cancelled).not.toHaveTextContent('Done');
  expect(within(cancelled).queryByRole('progressbar')).toBeNull();
});

it('opens a past task’s window, and its picture only once the list is open', () => {
  show({ pastTasks: [finished('3', 'Paint the gate')] });
  expect(pictures.asked).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Past Tasks 1' }));
  expect(pictures.asked).toContain('g1:3');
  fireEvent.click(screen.getByRole('button', { name: /^Paint the gate/u }));
  expect(screen.getByRole('dialog', { name: 'Paint the gate' })).toHaveTextContent('g1:3');
});

it('says under the tasks when the finished ones could not be read, with the requests still first', () => {
  const onRetry = vi.fn();
  show({ reviews: [review('1', 'Which road?')], unreadTasks: 'past tasks', onRetry });
  const request = section('Requests').getByRole('button', { name: /^Which road\?/u });
  const failure = screen.getByText('Could not load past tasks');
  expect(request.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(onRetry).toHaveBeenCalled();
});
