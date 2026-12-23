import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { ConversationReviews } from './ConversationReviews';
import { command } from './command-review-fixture';
import { ReviewLayoutContext, useTicketReviewLayout } from './TicketReviewLayout';
import { readSessionCommands, rememberScopedAnswer, scopedAnswerKey } from './useAnsweredReviews';
import { clearHistorySending, historySendScope, useHistorySending } from './useHistorySending';

const api = vi.hoisted(() => vi.fn());
const active = vi.hoisted(() => ({ reviews: [] as import('./useWorkerReviews').WorkerReview[] }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('./TicketScenes', () => ({ TicketScenes: () => null }));
vi.mock('./useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: active.reviews, loading: false, error: false }),
}));

afterEach(() => {
  cleanup();
  clearHistorySending();
  active.reviews = [];
  sessionStorage.clear();
  api.mockReset();
});

function showReviews(jobId?: string) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" jobId={jobId} />
    </QueryClientProvider>,
  );
  return client;
}

/** The same reviews in the layout of a task's window. */
function showWindow(tab: 'chat' | 'ticket' = 'chat') {
  function Window() {
    const layout = useTicketReviewLayout(tab, () => {});
    return (
      <ReviewLayoutContext.Provider value={layout}>
        <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
        <div ref={layout.setList} />
        <div ref={layout.setDock} />
      </ReviewLayoutContext.Provider>
    );
  }
  const client = new QueryClient();
  const element = () => (
    <QueryClientProvider client={client}>
      <Window />
    </QueryClientProvider>
  );
  const view = render(element());
  return { client, update: () => view.rerender(element()) };
}

const oldAnswer = {
  id: 'old',
  game_id: 'g',
  job_id: 'j',
  ticket: '12',
  title: 'Earlier',
  question: 'Earlier choice',
  command_id: 'c',
  decision_id: 'd',
  option_id: 'a',
  likes: [{ option_id: 'a', label: 'First' }],
  dislikes: [],
  notes: null,
  at: '2026-01-01T00:00:00Z',
};

it('uses chat media rules and keeps the review dialog scoped to this ticket', async () => {
  const mediaUrl = `http://localhost/blobs/sha256/${'a'.repeat(64)}`;
  const rich = {
    ...command,
    question: 'https://example.test/game',
    options: [
      {
        id: 'a',
        label: 'First https://example.test/game',
        media: { url: mediaUrl, poster: mediaUrl, width: 100, height: 100 },
      },
      {
        id: 'b',
        label: 'https://example.test/audio',
        media: { url: mediaUrl, width: 1, height: 1, duration_ms: 1000 },
      },
    ],
  };
  rememberScopedAnswer(
    'owner',
    'session',
    { ...command, ticket: '13', question: 'Another ticket' },
    {
      likes: ['a'],
      dislikes: [],
      optionId: 'a',
      choice: 'Picked First',
    },
  );
  api.mockImplementation((path: string) =>
    path.includes('/commands') ? { commands: [rich] } : path.includes('/reviews') ? { reviews: [] } : { rounds: [] },
  );
  showReviews();
  const video = await screen.findByRole('button', { name: 'Open A: First' });
  expect(screen.getByRole('article', { name: 'Choose' })).toBeVisible();
  expect(video.querySelector('img')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Open B: Option B' })).toHaveTextContent('Option B');
  expect(screen.getByRole('button', { name: 'Open B: Option B' }).querySelector('video, img')).toBeNull();
  expect(screen.queryByText(/https:\/\/example\.test/)).toBeNull();
  fireEvent.click(video);
  expect(screen.getByRole('dialog', { name: 'First' })).toBeVisible();
  expect(screen.queryByText('Another ticket')).toBeNull();
});

it('captures prior ledger rows before sending even if a refresh completes while the answer is in flight', async () => {
  let ledger = [oldAnswer];
  let commands = [command];
  let finish!: (value: unknown) => void;
  const response = new Promise((resolve) => {
    finish = resolve;
  });
  api.mockImplementation((path: string) =>
    path.endsWith('/answer')
      ? response
      : path.includes('/commands')
        ? { commands }
        : path.includes('/reviews')
          ? { reviews: ledger }
          : { rounds: [] },
  );
  const client = showReviews();
  await screen.findByText('First', { selector: '.pill.done' });
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).endsWith('/answer'))).toBe(true));
  commands = [];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await waitFor(() => expect(client.getQueryData(['conversation-commands', 'owner', 'g'])).toEqual({ commands: [] }));
  expect(screen.getByRole('article', { name: 'Which?' })).toBeVisible();
  ledger = [
    oldAnswer,
    { ...oldAnswer, id: 'new', title: 'New choice', question: 'Which?', at: '2026-01-02T00:00:00Z' },
  ];
  await act(() => client.refetchQueries({ queryKey: ['game-review-ledger', 'owner', 'g'] }));
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull());
  expect(screen.getAllByText('First', { selector: '.pill.done' })).toHaveLength(2);
  await act(async () => finish({ status: 'answered' }));
  await waitFor(() =>
    expect(readSessionCommands(scopedAnswerKey('owner', 'session'))[0]?.previousLedgerIds).toEqual(['old']),
  );
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull());
  expect(screen.getAllByText('First', { selector: '.pill.done' })).toHaveLength(2);
});

it('keeps the draft open and sends the refreshed decision version', async () => {
  let commands = [command];
  api.mockImplementation((path: string) =>
    path.includes('/commands') && !path.endsWith('/answer')
      ? { commands }
      : path.includes('/reviews')
        ? { reviews: [] }
        : { rounds: [] },
  );
  const client = showReviews();
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.change(screen.getByLabelText('Review note'), { target: { value: 'Keep this note' } });
  commands = [{ ...command, version: 3 }];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'A, thumbs up' })).toHaveAttribute('aria-pressed', 'false'),
  );
  expect(screen.getByLabelText('Review note')).toHaveValue('Keep this note');
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(readSessionCommands(scopedAnswerKey('owner', 'session'))).toMatchObject([
      { command: { version: 3 }, review: { notes: 'Keep this note' } },
    ]),
  );
});

// The requests are read again every 30 seconds. A newer version must not swap or fold the one the creator is looking at.
it.each(['chat', 'ticket'] as const)('keeps the opened request open at its newer version (%s)', async (tab) => {
  const doors = { ...command, command_id: 'c2', decision_id: 'd2', question: 'Which doors?' };
  let commands = [command, doors];
  api.mockImplementation((path: string) =>
    path.includes('/commands') ? { commands } : path.includes('/reviews') ? { reviews: [] } : { rounds: [] },
  );
  const { client } = showWindow(tab);
  fireEvent.click(await screen.findByRole('button', { name: 'Open request: Which doors?' }));
  expect(screen.getByRole('article', { name: 'Which doors?' })).toBeVisible();
  commands = [command, { ...doors, version: 3 }];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await waitFor(() => expect(client.getQueryData(['conversation-commands', 'owner', 'g'])).toEqual({ commands }));
  expect(screen.getByRole('article', { name: 'Which doors?' })).toBeVisible();
});

// A request is known by its round until its Command loads, and what was chosen by then is still the creator's.
it('keeps a half-made review when the Command of its round arrives', async () => {
  const media = ['a', 'b'].map((id) => ({ id, kind: 'still' as const, url: `/${id}.png` }));
  active.reviews = [{ kind: 'round', gameId: 'g', round: { id: 'r', ticket: '12', question: 'Which?', media } }];
  const verdicts = ['approved', 'needs_work'].map((id) => ({ id, label: id }));
  let commands: object[] = [];
  api.mockImplementation((path: string) =>
    path.includes('/commands') ? { commands } : path.includes('/reviews') ? { reviews: [] } : { rounds: [] },
  );
  const { client } = showWindow();
  fireEvent.click(await screen.findByRole('button', { name: 'B, thumbs up' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Review note' }), { target: { value: 'Wider' } });
  commands = [{ ...command, job_id: null, review_round_id: 'r', options: verdicts }];
  await act(async () => {
    await client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] });
    await new Promise((shown) => setTimeout(shown, 1)); // The query tells its readers on the next timer.
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  const sent = () => api.mock.calls.filter(([path]) => path.endsWith('/answer'));
  await waitFor(() => expect(sent()).toHaveLength(1));
  // It goes to the Command that asked, with what was chosen on the round.
  expect(sent()[0]![0]).toContain('/commands/d/');
  expect(JSON.stringify(sent()[0])).toMatch(/Wider.*B: Thumbs up/u);
});

it('releases both send locks when a history review fails and can be retried', async () => {
  let attempts = 0;
  api.mockImplementation((path: string) => {
    if (path.endsWith('/answer')) {
      if (++attempts === 1) throw new Error('offline');
      return {};
    }
    if (path.includes('/commands')) return { commands: [command] };
    if (path.includes('/reviews')) return { reviews: [] };
    return { rounds: [] };
  });
  showReviews();
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByText('That answer did not send. Try again.')).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send review' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  expect(attempts).toBe(2);
});

it('records the submitted version when a newer version arrives during the send', async () => {
  let commands = [command];
  let finish!: (value: unknown) => void;
  const response = new Promise((resolve) => {
    finish = resolve;
  });
  api.mockImplementation((path: string) =>
    path.endsWith('/answer')
      ? response
      : path.includes('/commands')
        ? { commands }
        : path.includes('/reviews')
          ? { reviews: [] }
          : { rounds: [] },
  );
  const client = showReviews();
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).endsWith('/answer'))).toBe(true));
  commands = [{ ...command, version: 3 }];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await act(async () => finish({}));
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  expect(await screen.findByRole('article', { name: 'Which?' })).toHaveClass('rv');
  expect(readSessionCommands(scopedAnswerKey('owner', 'session'))).toMatchObject([{ command: { version: 2 } }]);
});

it.each([
  ['ledger', false],
  ['advance', false],
  ['ledger', true],
] as const)('keeps the existing %s pending notice visible until closed (job-only: %s)', async (kind, jobOnly) => {
  const current = { ...command, ticket: jobOnly ? null : command.ticket, phase: 'mock' as const };
  const lock = renderHook(() =>
    useHistorySending(historySendScope('owner', 'session', 'g', current.ticket, current.job_id)),
  );
  api.mockImplementation((path: string) => {
    if (path.endsWith('/answer')) {
      if (kind === 'ledger') throw new ApiError(503, { error: 'review_ledger_pending' });
      return { advanced: false };
    }
    if (path.includes('/commands')) return { commands: [current] };
    if (path.includes('/reviews')) return { reviews: [] };
    return { rounds: [] };
  });
  showReviews('j');
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  const dialog = screen.getByRole('article', { name: 'Which?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Approve → Prototype' }));
  expect(
    await screen.findByText(
      kind === 'ledger'
        ? /Answer saved\. The review is still being recorded/
        : /Answer saved\. The phase advance is pending/,
    ),
  ).toBeVisible();
  await waitFor(() => expect(lock.result.current.sending).toHaveLength(0));
  expect(screen.queryByRole('button', { name: 'Approve → Prototype' })).toBeNull();
});

it('releases the send lock if the review closes before a pending advance response', async () => {
  let finish!: (value: unknown) => void;
  const response = new Promise((resolve) => {
    finish = resolve;
  });
  const current = { ...command, phase: 'mock' as const };
  const lock = renderHook(() => useHistorySending(historySendScope('owner', 'session', 'g', '12', 'j')));
  api.mockImplementation((path: string) =>
    path.endsWith('/answer')
      ? response
      : path.includes('/commands')
        ? { commands: [current] }
        : path.includes('/reviews')
          ? { reviews: [] }
          : { rounds: [] },
  );
  showReviews();
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Approve → Prototype' }));
  await act(async () => finish({ advanced: false }));
  await waitFor(() => expect(lock.result.current.sending).toHaveLength(0));
  expect(await screen.findByText(/Approved → Prototype/, { selector: '.pill.done' })).toBeVisible();
});

it('preserves the history ledger snapshot and other ticket answers while the dialog ledger is slow', async () => {
  let finishLedger!: (value: unknown) => void;
  const slowLedger = new Promise((resolve) => {
    finishLedger = resolve;
  });
  let ledgerReads = 0;
  api.mockImplementation((path: string) => {
    if (path.endsWith('/answer')) return {};
    if (path.includes('/commands')) return { commands: [command] };
    if (path.includes('/reviews')) return ++ledgerReads === 1 ? { reviews: [oldAnswer] } : slowLedger;
    return { rounds: [] };
  });
  showReviews();
  await screen.findByText('First', { selector: '.pill.done' });
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  rememberScopedAnswer(
    'owner',
    'session',
    { ...command, ticket: '13', decision_id: 'other' },
    {
      likes: ['b'],
      dislikes: [],
      optionId: 'b',
      choice: 'Picked Second',
    },
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => {
    const answers = readSessionCommands(scopedAnswerKey('owner', 'session'));
    expect(answers.find(({ command }) => command.decision_id === 'd')?.previousLedgerIds).toEqual(['old']);
    expect(answers.some(({ command }) => command.decision_id === 'other')).toBe(true);
  });
  await act(async () => finishLedger({ reviews: [oldAnswer] }));
});

it('removes an open round when the same history round already has a verdict', async () => {
  const round = { id: 'r', ticket: '12', question: 'Review the forest', media: [], postedAt: '2026-01-01T00:00:00Z' };
  active.reviews = [{ kind: 'round', gameId: 'g', round }];
  api.mockImplementation((path: string) =>
    path.includes('review-rounds')
      ? { rounds: [{ ...round, verdict: 'approved' }] }
      : path.includes('/commands')
        ? { commands: [] }
        : { reviews: [] },
  );
  showReviews();
  expect(await screen.findByRole('img', { name: /thumbs up/i })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Review for task 12' })).toBeNull();
});

// The reads of a task come back in any order. In between a request must not show as another card, or an answer twice.
it('holds a round back until its Commands and the saved answers are read', async () => {
  const round = { id: 'r', ticket: '12', question: 'Which doors?', media: [], postedAt: '2026-01-01T00:00:00Z' };
  const decided = { ...round, verdict: 'approved', verdictAt: '2026-01-02T00:00:00Z' };
  const rounds = [
    { ...decided, id: 'oldest', question: 'Oldest round' },
    { ...decided, id: 'earlier', question: 'Earlier round', commandIds: ['e'] },
  ];
  active.reviews = [{ kind: 'round', gameId: 'g', round: { ...round, commandIds: ['d'] } }];
  const answer: Record<string, (value: object) => void> = {};
  api.mockImplementation((path: string) =>
    path.includes('review-rounds') ? { rounds } : new Promise((resolve) => (answer[path.split('/').at(-1)!] = resolve)),
  );
  showReviews();
  expect(await screen.findByText('Oldest round')).toBeVisible();
  expect(screen.queryByText('Earlier round')).toBeNull();
  await act(async () => answer.reviews!({ reviews: [] }));
  expect(await screen.findByText('Earlier round')).toBeVisible();
  expect(screen.queryByText('Which doors?')).toBeNull();
  // A Command that is not among them leaves its round to answer.
  await act(async () => answer.commands!({ commands: [] }));
  expect(await screen.findByRole('region', { name: 'Review for task 12' })).toBeVisible();
});

it('keeps an older decided round when a later ledger answer reuses its decision ID', async () => {
  const round = {
    id: 'r',
    ticket: '12',
    question: 'Earlier round',
    media: [],
    decisionIds: ['d'],
    verdict: 'approved',
    postedAt: '2026-01-01T00:00:00Z',
  };
  const later = { ...oldAnswer, id: 'later', question: 'Later choice', at: '2026-01-03T00:00:00Z' };
  api.mockImplementation((path: string) =>
    path.includes('review-rounds')
      ? { rounds: [round] }
      : path.includes('/commands')
        ? { commands: [] }
        : { reviews: [later] },
  );
  showReviews();
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  expect((await screen.findByRole('img', { name: /thumbs up/i })).closest('.past')).toHaveTextContent('Earlier round');
});

it('keeps a game decision with missing media pending without answer controls', async () => {
  const missing = { ...command, options: command.options.map((option) => ({ ...option, media: undefined })) };
  api.mockImplementation((path: string) =>
    path.endsWith('/missing-media')
      ? Promise.resolve({})
      : path.includes('/commands')
        ? { commands: [missing] }
        : path.includes('/reviews')
          ? { reviews: [] }
          : { rounds: [] },
  );
  showReviews();
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
});

it('shows one row for a round whose verdict came from its own ledger answer', async () => {
  const round = {
    id: 'r',
    round: 2,
    ticket: '12',
    question: 'Same question',
    media: [],
    commandIds: ['d'],
    decisionIds: ['forest-mood'],
    verdict: 'approved',
    postedAt: '2025-12-31T00:00:00Z',
    verdictAt: '2026-01-01T00:00:05Z',
  };
  api.mockImplementation((path: string) =>
    path.includes('review-rounds')
      ? { rounds: [round] }
      : path.includes('/commands')
        ? { commands: [] }
        : { reviews: [oldAnswer] },
  );
  showReviews();
  const answer = await screen.findByText('First', { selector: '.pill.done' });
  await waitFor(() => expect(answer.closest('.past')).toHaveTextContent('Round 2'));
  expect(screen.queryByText('Same question')).toBeNull();
});
