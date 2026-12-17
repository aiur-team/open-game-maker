import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConversationReviews } from './ConversationReviews';
import { TicketConversation } from './TicketConversation';
import { reviewConversation } from './review-conversation-target';
import { command } from './command-review-fixture';
import { readSessionCommands, rememberScopedAnswer, scopedAnswerKey } from './useAnsweredReviews';
import { clearHistorySending } from './useHistorySending';

const principal = vi.hoisted(() => ({ id: 'owner', sessionId: 'session' }));
const activeReviews = vi.hoisted(() => ({ items: [] as import('./useWorkerReviews').WorkerReview[] }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: principal.id }, session: { id: principal.sessionId } } }),
}));
vi.mock('./useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: activeReviews.items, loading: false, error: false }),
}));
vi.mock('./TicketScenes', () => ({ TicketScenes: () => null }));

afterEach(() => {
  cleanup();
  clearHistorySending();
  principal.id = 'owner';
  principal.sessionId = 'session';
  activeReviews.items = [];
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function installResponses(data: {
  commands?: unknown[];
  reviews?: unknown[];
  rounds?: unknown[];
  previewChanges?: unknown[];
  ledgerPending?: boolean;
  answerGate?: Promise<void>;
}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      const answering = path.endsWith('/answer');
      if (answering && data.answerGate) await data.answerGate;
      const body =
        answering && data.ledgerPending
          ? { error: 'review_ledger_pending' }
          : path.includes('/conversation')
            ? { messages: [], workerUnavailable: false }
            : path.includes('review-rounds')
              ? { rounds: data.rounds ?? [], previewChanges: data.previewChanges ?? [] }
              : path.includes('/commands')
                ? { commands: data.commands ?? [] }
                : { reviews: data.reviews ?? [] };
      return new Response(JSON.stringify(body), {
        status: answering && data.ledgerPending ? 503 : 200,
        headers: { 'content-type': 'application/json', 'x-ogm-user-id': 'owner' },
      });
    }),
  );
}

function show(data: {
  commands?: unknown[];
  reviews?: unknown[];
  rounds?: unknown[];
  ledgerPending?: boolean;
  answerGate?: Promise<void>;
}) {
  installResponses(data);
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

it.each([false, true])(
  'does not reopen a just-answered decision while the command feed is stale (ledger pending: %s)',
  async (ledgerPending) => {
    const view = show({ commands: [command], ledgerPending });
    fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
    await waitFor(() =>
      expect(readSessionCommands(scopedAnswerKey('owner', 'session'))).toMatchObject([
        { command: { decision_id: 'd', version: 2 }, review: { choice: 'Picked First' } },
      ]),
    );
    await waitFor(() => expect(screen.getByText('Picked First').closest('.worker-review-answered')).not.toBeNull());
    view.unmount();
    const reopened = show({ commands: [command], ledgerPending });
    await waitFor(() =>
      expect(reopened.client.getQueryState(['conversation-commands', 'owner', 'g'])?.status).toBe('success'),
    );
    expect((await screen.findByText('Picked First')).closest('.worker-review-answered')).toHaveTextContent('Which?');
    expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull();
  },
);

it('keeps a reopened decision pending beside the earlier choice in this ticket history', async () => {
  show({
    commands: [command],
    reviews: [
      {
        id: 'old-answer',
        game_id: 'g',
        ticket: '12',
        job_id: 'j',
        title: 'Earlier choice',
        question: 'Earlier choice',
        command_id: 'c',
        decision_id: 'd',
        option_id: 'a',
        likes: [{ option_id: 'a', label: 'First' }],
        dislikes: [],
        notes: null,
        at: '2025-12-31T00:00:00Z',
      },
    ],
  });
  const picked = await screen.findByText('Picked First');
  expect(picked).toHaveClass('ogm-status-done');
  expect(picked.closest('.worker-review-answered')).toHaveTextContent('Earlier choice');
  expect(await screen.findByRole('region', { name: 'Choose' })).toHaveAttribute('data-decision-pending');
});

it('keeps a successful session answer visible until its ledger row arrives', async () => {
  sessionStorage.setItem(
    scopedAnswerKey('owner', 'session'),
    JSON.stringify([{ command, review: { likes: ['b'], dislikes: [], optionId: 'b', choice: 'Picked Second' } }]),
  );
  show({});
  expect((await screen.findByText('Picked Second')).closest('.worker-review-answered')).toHaveTextContent('Which?');
});

it('shows the picked choice only on its row in the ticket conversation', async () => {
  rememberScopedAnswer('owner', 'session', command, {
    likes: ['b'],
    dislikes: [],
    optionId: 'b',
    choice: 'Picked Second',
  });
  installResponses({});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'g', ticket: '12', title: 'Build' }} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole('dialog');
  await screen.findByText('Which?');
  const choices = within(dialog).getAllByText('Picked Second');
  expect(choices).toHaveLength(1);
  expect(choices[0]!.closest('.worker-review-answered')).toHaveTextContent('Which?');
});

it.each([false, true])(
  'keeps a just-answered round in history while its ledger catches up (recorded: %s)',
  async (recorded) => {
    const recentAnswer = {
      kind: 'round' as const,
      id: 'round-1',
      title: 'Review the forest',
      choice: 'Looks right',
      sessionId: 'session',
    };
    const ticket = { gameId: 'g', ticket: '12', title: 'Build', recentAnswer };
    const client = new QueryClient();
    installResponses({
      rounds: recorded
        ? [{ id: 'round-1', ticket: '12', question: 'Review the forest', verdict: 'approved', media: [] }]
        : [],
    });
    render(
      <QueryClientProvider client={client}>
        <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(client.getQueryState(['ticket-review-history', 'owner', 'g', '12'])?.status).toBe('success'),
    );
    const picked = await screen.findByText('Picked Looks right');
    expect(picked.closest('.worker-review-answered')).toHaveTextContent('Review the forest');
    expect(screen.getAllByText('Picked Looks right')).toHaveLength(1);
  },
);

it('keeps an answered round after reopening when an older ledger entry reused its decision ID', async () => {
  show({
    rounds: [
      {
        id: 'round-1',
        ticket: '12',
        question: 'Review the forest',
        verdict: 'approved',
        decisionIds: ['d'],
        postedAt: '2026-01-01T00:00:00Z',
        media: [],
      },
    ],
    reviews: [
      {
        id: 'old',
        game_id: 'g',
        ticket: '12',
        title: 'Earlier choice',
        question: 'Earlier choice',
        decision_id: 'd',
        option_id: 'a',
        likes: [{ option_id: 'a', label: 'First' }],
        dislikes: [],
        notes: null,
        at: '2025-12-31T00:00:00Z',
      },
    ],
  });
  expect(await screen.findByText('Picked First')).toBeVisible();
  expect((await screen.findByText('Picked Looks right')).closest('.worker-review-answered')).toHaveTextContent(
    'Review the forest',
  );
});

it('does not carry a recently answered core decision across an account change', async () => {
  const recentAnswer = {
    kind: 'command' as const,
    command: { ...command, source: 'core' as const },
    review: { likes: ['b'], dislikes: [], choice: 'Picked Second' },
    at: '2026-01-01T00:00:00Z',
    sessionId: 'session',
  };
  installResponses({});
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ source: 'core', ticket: '12', title: 'Build', recentAnswer }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Picked Second')).toBeVisible();
  principal.id = 'different-owner';
  view.rerender(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ source: 'core', ticket: '12', title: 'Build', recentAnswer }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('Picked Second')).toBeNull();
});

it('does not carry a recent round choice into a different session', async () => {
  const ticket = {
    gameId: 'g',
    ticket: '12',
    title: 'Build',
    recentAnswer: { kind: 'round' as const, id: 'r', title: 'Round', choice: 'Looks right', sessionId: 'session' },
  };
  installResponses({});
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Picked Looks right')).toBeVisible();
  principal.sessionId = 'new-session';
  view.rerender(
    <QueryClientProvider client={client}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('Picked Looks right')).toBeNull();
});

it('shows a directly answered round in history while the history refresh catches up', async () => {
  activeReviews.items = [
    {
      kind: 'round',
      gameId: 'g',
      round: { id: 'r', ticket: '12', question: 'Review the forest', media: [], postedAt: '2026-01-01T00:00:00Z' },
    },
  ];
  show({});
  fireEvent.click(await screen.findByRole('button', { name: 'Looks right' }));
  expect((await screen.findByText('Picked Looks right')).closest('.worker-review-answered')).toHaveTextContent(
    'Review the forest',
  );
});

it('keeps the picked preview choice on the changed-per-notes row', async () => {
  const ticket = reviewConversation(
    {
      kind: 'standalone-preview',
      gameId: 'g',
      preview: { buildId: 'preview-1', ticket: '12', title: 'Preview', createdAt: '2026-01-01T00:00:00Z' },
    },
    'Needs work',
    'session',
    'owner',
  );
  installResponses({ previewChanges: [{ id: 'preview-1', postedAt: '2026-01-01T00:00:00Z', sha: 'a'.repeat(40) }] });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText('Changed per notes');
  expect((await screen.findByText('Picked Needs work')).closest('.worker-review-answered')).toHaveTextContent(
    'Changed per notes',
  );
  expect(screen.getAllByText('Picked Needs work')).toHaveLength(1);
  view.unmount();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'g', ticket: '12', title: 'Build' }} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText('Changed per notes');
  expect((await screen.findByText('Picked Needs work')).closest('.worker-review-answered')).toHaveTextContent(
    'Changed per notes',
  );
});

it('shows a recently answered core decision on its conversation row', async () => {
  const recentAnswer = {
    kind: 'command' as const,
    command: { ...command, source: 'core' as const },
    review: { likes: ['b'], dislikes: [], choice: 'Picked Second' },
    at: '2026-01-01T00:00:00Z',
    sessionId: 'session',
  };
  installResponses({});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ source: 'core', ticket: '12', title: 'Build', recentAnswer }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const picked = await screen.findByText('Picked Second');
  expect(picked.closest('.worker-review-answered')).toHaveTextContent('Which?');
});

it('keeps a recent round choice when an older ledger row reused its decision ID', async () => {
  const recentAnswer = {
    kind: 'round' as const,
    id: 'round-1',
    title: 'Review the forest',
    choice: 'Looks right',
    sessionId: 'session',
  };
  const ticket = { gameId: 'g', ticket: '12', title: 'Build', recentAnswer };
  installResponses({
    rounds: [
      {
        id: 'round-1',
        ticket: '12',
        question: 'Review the forest',
        verdict: 'approved',
        decisionIds: ['d'],
        media: [],
      },
    ],
    reviews: [
      {
        id: 'old-answer',
        game_id: 'g',
        ticket: '12',
        title: 'Earlier choice',
        question: 'Earlier choice',
        decision_id: 'd',
        option_id: 'a',
        likes: [{ option_id: 'a', label: 'First' }],
        dislikes: [],
        notes: null,
        at: '2025-12-31T00:00:00Z',
      },
    ],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Picked First')).toBeVisible();
  expect((await screen.findByText('Picked Looks right')).closest('.worker-review-answered')).toHaveTextContent(
    'Review the forest',
  );
});

it('does not hide an open decision because a different ticket used its ID', async () => {
  rememberScopedAnswer(
    'owner',
    'session',
    { ...command, ticket: '13' },
    {
      likes: ['a'],
      dislikes: [],
      optionId: 'a',
      choice: 'Picked First',
    },
  );
  installResponses({ commands: [command] });
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="13" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Picked First')).toBeVisible();
  view.rerender(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('region', { name: 'Choose' })).toHaveAttribute('data-decision-pending');
  expect(screen.queryByText('Picked First')).toBeNull();
});

it('keeps a session-only answer on its own ticket history row', async () => {
  rememberScopedAnswer('owner', 'session', command, {
    likes: ['b'],
    dislikes: [],
    optionId: 'b',
    choice: 'Picked Second',
  });
  show({});
  const picked = await screen.findByText('Picked Second');
  expect(picked).toHaveClass('ogm-status-done');
  expect(picked.closest('.worker-review-answered')).toHaveTextContent('Which?');
  expect(within(screen.getByLabelText('Reviews')).getAllByText('Picked Second')).toHaveLength(1);
});

it('names the selected verdict on the answered round row', async () => {
  show({
    rounds: [
      {
        id: 'round-1',
        ticket: '12',
        question: 'Review the forest',
        verdict: 'approved',
        postedAt: '2026-01-01T00:00:00Z',
        media: [],
      },
    ],
  });
  const picked = await screen.findByText('Picked Looks right');
  expect(picked).toHaveClass('ogm-status-done');
  expect(picked.closest('.worker-review-answered')).toHaveTextContent('Review the forest');
});
