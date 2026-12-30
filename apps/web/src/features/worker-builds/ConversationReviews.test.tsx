import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConversationReviews } from './ConversationReviews';
import { ReviewLayoutContext, useTicketReviewLayout, type TaskTab } from './TicketReviewLayout';
import { command } from './command-review-fixture';

const active = vi.hoisted(() => ({ reviews: [] as import('./useWorkerReviews').WorkerReview[] }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('../commands-inbox/commands', () => ({ useGameCommands: () => ({ commands: [], refetch: vi.fn() }) }));
vi.mock('./useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: active.reviews, loading: false, error: false }),
}));
afterEach(() => {
  cleanup();
  active.reviews = [];
  vi.unstubAllGlobals();
});

it('shows the real single clip for a linked legacy verdict command, even with posters on its options', async () => {
  const round = {
    id: 'trailer',
    ticket: '12',
    question: 'Trailer?',
    media: [{ kind: 'clip' as const, url: '/trailer.mp4' }],
  };
  const linked = {
    ...command,
    review_round_id: round.id,
    question: round.question,
    options: ['approved', 'needs_work'].map((id) => ({
      id,
      label: id,
      media: { kind: 'video', url: '/trailer.mp4', poster: '/poster.png', width: 100, height: 100 },
    })),
  };
  active.reviews = [{ kind: 'round', gameId: 'game', round }];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            String(url).includes('/commands')
              ? { commands: [linked] }
              : String(url).includes('/review-rounds')
                ? { rounds: [round] }
                : { reviews: [] },
          ),
          { headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="game" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryState(['conversation-commands', 'owner', 'game'])?.status).toBe('success'));
  const card = await screen.findByRole('article', { name: 'Trailer?' });
  expect(card.querySelectorAll('.rv-ab > *')).toHaveLength(1);
  expect(screen.getAllByRole('article', { name: 'Trailer?' })).toHaveLength(1);
  fireEvent.click(within(card).getByRole('button', { name: 'Open A: Option A' }));
  expect((await screen.findByRole('dialog', { name: 'Option A' })).querySelector('video')).toHaveAttribute(
    'src',
    '/trailer.mp4',
  );
});

it('shows only this ticket’s reviews in chronological order', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            String(url).includes('review-rounds')
              ? { rounds: [] }
              : {
                  reviews: [
                    {
                      id: 'new',
                      ticket: '12',
                      title: 'New review',
                      at: '2026-01-02T00:00:00Z',
                      notes: 'New',
                      likes: [],
                      dislikes: [],
                    },
                    {
                      id: 'other',
                      ticket: '13',
                      title: 'Other ticket',
                      at: '2026-01-03T00:00:00Z',
                      notes: 'Other',
                      likes: [],
                      dislikes: [],
                    },
                    {
                      id: 'old',
                      ticket: '12',
                      title: 'Old review',
                      at: '2026-01-01T00:00:00Z',
                      notes: 'Old',
                      likes: [],
                      dislikes: [],
                    },
                  ],
                },
          ),
          { headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="game" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  const list = await screen.findByLabelText('Reviews', {}, { timeout: 30000 });
  await screen.findByText('New review', {}, { timeout: 30000 });
  expect(within(list).queryByText('Other ticket')).toBeNull();
  expect([...list.querySelectorAll('.past b')].map((element) => element.textContent)).toEqual([
    'Old review',
    'New review',
  ]);
});

// An empty list must not pass for "no requests": the reader is told on whichever tab lists them, and only once.
it('says beside the requests when some could not be loaded', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 500 })),
  );
  function Example({ tab }: { tab: TaskTab }) {
    const layout = useTicketReviewLayout(tab, () => {});
    return (
      <ReviewLayoutContext.Provider value={layout}>
        <div hidden={tab !== 'chat'}>
          <ConversationReviews gameId="game" ticket="12" creatorId="owner" />
        </div>
        {tab === 'ticket' && <div role="region" aria-label="Task" ref={layout.setList} />}
      </ReviewLayoutContext.Provider>
    );
  }
  const client = new QueryClient();
  const show = (tab: TaskTab) => (
    <QueryClientProvider client={client}>
      <Example tab={tab} />
    </QueryClientProvider>
  );
  const view = render(show('chat'));
  expect(await screen.findByRole('alert', {}, { timeout: 30000 })).toHaveTextContent(
    'Some reviews could not be loaded.',
  );
  view.rerender(show('ticket'));
  const task = screen.getByRole('region', { name: 'Task' });
  expect(await within(task).findByRole('alert')).toBeVisible();
  expect(screen.getAllByText('Some reviews could not be loaded.')).toHaveLength(1);
});

it('shows a standalone preview completion returned by history after reload', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            String(url).includes('review-rounds')
              ? { rounds: [], previewChanges: [{ id: 'preview-id', postedAt: '2026-01-01', sha: 'b'.repeat(40) }] }
              : { reviews: [] },
          ),
          { headers: { 'content-type': 'application/json' } },
        ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConversationReviews gameId="game" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/^Changed per notes/, {}, { timeout: 30000 })).toBeTruthy();
});

// Commands and their answers belong to the instance's owner; any other maker is refused both lists on every task chat.
it('shows a maker who is not the owner the reviews of the task without a loading error', async () => {
  const round = {
    id: 'r1',
    ticket: '12',
    question: 'Which door?',
    verdict: 'approved',
    media: [{ kind: 'still' as const, url: '/door.png' }],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes('/review-rounds')
        ? new Response(JSON.stringify({ rounds: [round] }), { headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
    ),
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="game" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  // The task's own review is there and all four lists have answered, so the message would be on screen by now.
  expect(await screen.findByText('Which door?', {}, { timeout: 30000 })).toBeVisible();
  await waitFor(() =>
    expect(
      ['conversation-commands', 'game-review-ledger'].map(
        (key) => client.getQueryState([key, 'owner', 'game'])?.fetchStatus,
      ),
    ).toEqual(['idle', 'idle']),
  );
  await act(async () => {});
  expect(screen.queryByRole('alert')).toBeNull();
});
