import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api/client';
import { ConversationReviews } from './ConversationReviews';
import { command } from './command-review-fixture';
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  const video = await screen.findByRole('button', { name: 'First' });
  expect(screen.getByRole('article', { name: 'Choose' })).toBeVisible();
  expect(video.querySelector('video')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Option B' }).querySelector('video, img')).toBeNull();
  expect(screen.queryByText(/https:\/\/example\.test/)).toBeNull();
  fireEvent.click(video);
  expect(screen.getByRole('dialog', { name: 'Needs Review' })).toBeVisible();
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
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  await screen.findByText('First', { selector: '.ogm-status-done' });
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Needs Review' })).getByRole('button', { name: 'Pick A: First' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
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
  expect(screen.getAllByText('First', { selector: '.ogm-status-done' })).toHaveLength(2);
  await act(async () => finish({ status: 'answered' }));
  await waitFor(() =>
    expect(readSessionCommands(scopedAnswerKey('owner', 'session'))[0]?.previousLedgerIds).toEqual(['old']),
  );
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull());
  expect(screen.getAllByText('First', { selector: '.ogm-status-done' })).toHaveLength(2);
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
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Keep this note' } });
  commands = [{ ...command, version: 3 }];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  expect(await screen.findByText('New round')).toBeVisible();
  expect(screen.getByLabelText('Note (optional)')).toHaveValue('Keep this note');
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() =>
    expect(readSessionCommands(scopedAnswerKey('owner', 'session'))).toMatchObject([
      { command: { version: 3 }, review: { notes: 'Keep this note' } },
    ]),
  );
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  expect(
    await within(screen.getByRole('dialog', { name: 'Pick A: First' })).findByText(
      'That answer did not send. Try again.',
    ),
  ).toBeVisible();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send choice' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  expect(await screen.findByText('First', { selector: '.ogm-status-done' })).toBeVisible();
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
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).endsWith('/answer'))).toBe(true));
  commands = [{ ...command, version: 3 }];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await act(async () => finish({}));
  expect(await screen.findByText('First', { selector: '.ogm-status-done' })).toBeVisible();
  expect(await screen.findByRole('article', { name: 'Which?' })).toHaveClass('command-open');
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" jobId="j" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  const dialog = screen.getByRole('dialog', { name: 'Needs Review' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Approve → Prototype' }));
  expect(
    await within(dialog).findByText(
      kind === 'ledger'
        ? 'Answer saved. The review is still being recorded; you do not need to send it again.'
        : 'Answer saved. The phase advance is pending and will retry automatically.',
    ),
  ).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Approve → Prototype' })).toBeDisabled();
  expect(lock.result.current.sending).toHaveLength(1);
  const close = within(dialog).getByRole('button', { name: 'Close' });
  await waitFor(() => expect(close).toBeEnabled(), { timeout: 10_000 });
  fireEvent.click(close);
  await waitFor(() => expect(lock.result.current.sending).toHaveLength(0));
  expect(await screen.findByText('Approved → Prototype', { selector: '.ogm-status-done' })).toBeVisible();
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  const dialog = screen.getByRole('dialog', { name: 'Needs Review' });
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve → Prototype' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
  });
  expect(screen.queryByRole('dialog', { name: 'Needs Review' })).toBeNull();
  await act(async () => finish({ advanced: false }));
  await waitFor(() => expect(lock.result.current.sending).toHaveLength(0));
  expect(await screen.findByText('Approved → Prototype', { selector: '.ogm-status-done' })).toBeVisible();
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  await screen.findByText('First', { selector: '.ogm-status-done' });
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  await waitFor(() => expect(ledgerReads).toBeGreaterThan(1));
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
  fireEvent.click(screen.getByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Looks right', { selector: '.ogm-status-done' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Review for ticket 12' })).toBeNull();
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('First', { selector: '.ogm-status-done' })).toBeVisible();
  expect(
    (await screen.findByText('Looks right', { selector: '.ogm-status-done' })).closest('.worker-review-answered'),
  ).toHaveTextContent('Earlier round');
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
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'First' }));
  expect(screen.getByRole('dialog', { name: 'Needs Review' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send choice' })).toBeNull();
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
});
