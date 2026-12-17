import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConversationReviews } from './ConversationReviews';
import { command } from './command-review-fixture';
import { readSessionCommands, scopedAnswerKey } from './useAnsweredReviews';
import { clearHistorySending } from './useHistorySending';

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
  await screen.findByText('Picked First');
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(api.mock.calls.some(([path]) => String(path).endsWith('/answer'))).toBe(true));
  commands = [];
  await act(() => client.refetchQueries({ queryKey: ['conversation-commands', 'owner', 'g'] }));
  await waitFor(() => expect(client.getQueryData(['conversation-commands', 'owner', 'g'])).toEqual({ commands: [] }));
  expect(screen.getByRole('region', { name: 'Choose' })).toBeVisible();
  ledger = [
    oldAnswer,
    { ...oldAnswer, id: 'new', title: 'New choice', question: 'Which?', at: '2026-01-02T00:00:00Z' },
  ];
  await act(() => client.refetchQueries({ queryKey: ['game-review-ledger', 'owner', 'g'] }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull());
  expect(screen.getAllByText('Picked First')).toHaveLength(2);
  await act(async () => finish({ status: 'answered' }));
  await waitFor(() =>
    expect(readSessionCommands(scopedAnswerKey('owner', 'session'))[0]?.previousLedgerIds).toEqual(['old']),
  );
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull());
  expect(screen.getAllByText('Picked First')).toHaveLength(2);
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
  expect(await screen.findByText('Picked Looks right')).toBeVisible();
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
  expect(await screen.findByText('Picked First')).toBeVisible();
  expect((await screen.findByText('Picked Looks right')).closest('.worker-review-answered')).toHaveTextContent(
    'Earlier round',
  );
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
  expect(await screen.findByRole('region', { name: 'Choose' })).toHaveAttribute('data-decision-pending');
  expect(screen.queryByRole('button', { name: 'Pick A: First' })).toBeNull();
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
});
