import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { command } from './command-review-fixture';
import { ReviewInbox } from './ReviewInbox';
import { clearHistorySending } from './useHistorySending';
import { rememberScopedAnswer } from './useAnsweredReviews';

const api = vi.hoisted(() =>
  vi.fn(async (): Promise<{ status: string; reviews: unknown[] }> => ({ status: 'answered', reviews: [] })),
);
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('./TicketConversation', () => ({
  TicketConversation: ({ onClose }: { onClose(): void }) => <button onClick={onClose}>Close conversation</button>,
}));

afterEach(() => {
  cleanup();
  clearHistorySending();
  sessionStorage.clear();
});

it('keeps the other ticket in the review queue after answering a reused decision ID', async () => {
  const first = { ...command, ticket: '1', title: 'First ticket' };
  const second = { ...command, ticket: '2', title: 'Second ticket' };
  const onCurrentChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewInbox
        commands={[first, second]}
        reviews={[]}
        initialCommand={first}
        onCurrentChange={onCurrentChange}
        creatorId="owner"
        answerScope={{ scope: 'all', games: ['g'], creatorId: 'owner', sessionId: 'session', includeLedger: true }}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('2 left')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Close conversation' }));
  // The answered review steps aside by itself (#3892): the other ticket's is up without a tap on Next.
  expect(await screen.findByText('1 left')).toBeVisible();
  await waitFor(() => expect(onCurrentChange).toHaveBeenCalledWith(undefined, second, undefined));
});

it.each(['session', 'ledger'])('opens the correct answered ticket from a %s row', async (source) => {
  const first = { ...command, ticket: '1', title: 'First ticket' };
  const second = { ...command, ticket: '2', title: 'Second ticket' };
  const review = {
    id: 'saved',
    game_id: 'g',
    job_id: 'j',
    ticket: '2',
    title: second.title,
    question: second.question,
    command_id: second.command_id,
    decision_id: second.decision_id,
    option_id: 'b',
    likes: [{ option_id: 'b', label: 'Second' }],
    dislikes: [],
    notes: null,
    at: '2026-01-02T00:00:00Z',
  };
  if (source === 'session')
    rememberScopedAnswer('owner', 'session', second, {
      likes: ['b'],
      dislikes: [],
      optionId: 'b',
      choice: 'Picked Second',
    });
  api.mockImplementation(async () => ({ status: 'answered', reviews: source === 'ledger' ? [review] : [] }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewInbox
        commands={[first]}
        reviews={[]}
        initialCommand={first}
        creatorId="owner"
        answerScope={{ scope: 'all', games: ['g'], creatorId: 'owner', sessionId: 'session', includeLedger: true }}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Second ticket/ }));
  expect(await screen.findByText('The worker already has this answer.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'A, thumbs up' })).toBeNull();
});
