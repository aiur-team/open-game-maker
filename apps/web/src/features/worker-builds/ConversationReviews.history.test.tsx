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
          : path.endsWith('/v1/me')
            ? { user: { id: principal.id }, capability: 'creator', platformRole: 'none' }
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

it('opens each historical decision version with its own image even when the votes match', async () => {
  const versions = [1, 2].map((version) => ({
    command: {
      ...command,
      version,
      question: `Direction ${version}`,
      options: command.options.map((option) => ({
        ...option,
        media: { ...option.media!, url: `/version-${version}.png` },
      })),
    },
    review: { likes: ['a'], dislikes: [], optionId: 'a', choice: 'Picked First', notes: 'Keep the lighting' },
    at: `2026-01-0${version}T00:00:00Z`,
    previousLedgerIds: version === 1 ? [] : ['answer-1'],
  }));
  sessionStorage.setItem(scopedAnswerKey('owner', 'session'), JSON.stringify(versions));
  const ledger = versions.map(({ command: item, at }) => ({
    id: `answer-${item.version}`,
    game_id: 'g',
    ticket: '12',
    job_id: 'j',
    title: item.question,
    question: item.question,
    command_id: item.command_id,
    decision_id: item.decision_id,
    option_id: 'a',
    likes: [{ option_id: 'a', label: 'First' }],
    dislikes: [],
    notes: 'Keep the lighting',
    at,
  }));
  installResponses({ reviews: ledger });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TicketConversation ticket={{ gameId: 'g', ticket: '12', title: 'Build' }} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryState(['game-review-ledger', 'owner', 'g'])?.status).toBe('success'));
  const old = await screen.findByRole('button', { name: /^Direction 1/ });
  expect(old.querySelector('img')).toHaveAttribute('src', '/version-1.png');
  expect(old).not.toHaveTextContent('Keep the lighting');
  fireEvent.click(old);
  expect((await screen.findByRole('article', { name: 'Direction 1' })).querySelector('img')).toHaveAttribute(
    'src',
    '/version-1.png',
  );
  expect(screen.getByRole('article', { name: 'Direction 1' })).toHaveTextContent('Keep the lighting');
});

it.each([false, true])(
  'does not reopen a just-answered decision while the command feed is stale (ledger pending: %s)',
  async (ledgerPending) => {
    const view = show({ commands: [command], ledgerPending });
    fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
    await waitFor(() =>
      expect(readSessionCommands(scopedAnswerKey('owner', 'session'))).toMatchObject([
        { command: { decision_id: 'd', version: 2 }, review: { choice: 'Picked First' } },
      ]),
    );
    await waitFor(() => expect(screen.getByText('First', { selector: '.pill.done' }).closest('.past')).not.toBeNull());
    view.unmount();
    const reopened = show({ commands: [command], ledgerPending });
    await waitFor(() =>
      expect(reopened.client.getQueryState(['conversation-commands', 'owner', 'g'])?.status).toBe('success'),
    );
    expect((await screen.findByText('First', { selector: '.pill.done' })).closest('.past')).toHaveTextContent('Which?');
    expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull();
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
  const picked = await screen.findByText('First', { selector: '.pill.done' });
  expect(picked).toHaveClass('pill', 'done');
  expect(picked.closest('.past')).toHaveTextContent('Earlier choice');
  expect(await screen.findByRole('article', { name: 'Which?' })).toHaveClass('rv');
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
  const choices = within(dialog).getAllByText('Second', { selector: '.pill.done' });
  expect(choices).toHaveLength(1);
  expect(choices[0]!.closest('.past')).toHaveTextContent('Which?');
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
    const picked = await screen.findByRole('img', { name: /thumbs up/i });
    expect(picked.closest('.past')).toHaveTextContent('Review the forest');
    expect(screen.getAllByRole('img', { name: /thumbs up/i })).toHaveLength(1);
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
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  expect((await screen.findByRole('img', { name: /thumbs up/i })).closest('.past')).toHaveTextContent(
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
  expect(await screen.findByText('Second', { selector: '.pill.done' })).toBeVisible();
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
  expect(screen.queryByText('Second', { selector: '.pill.done' })).toBeNull();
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
  expect(await screen.findByRole('img', { name: /thumbs up/i })).toBeVisible();
  principal.sessionId = 'new-session';
  view.rerender(
    <QueryClientProvider client={client}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('img', { name: /thumbs up/i })).toBeNull();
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
  fireEvent.click(await screen.findByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect((await screen.findByRole('img', { name: /thumbs up/i })).closest('.past')).toHaveTextContent(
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
  await screen.findByText(/^Changed per notes/);
  expect((await screen.findByText('Needs changes', { selector: '.pill.wait' })).closest('.past')).toHaveTextContent(
    'Changed per notes',
  );
  expect(screen.getAllByText('Needs changes', { selector: '.pill.wait' })).toHaveLength(1);
  view.unmount();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'g', ticket: '12', title: 'Build' }} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText(/^Changed per notes/);
  expect((await screen.findByText('Needs changes', { selector: '.pill.wait' })).closest('.past')).toHaveTextContent(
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
  const picked = await screen.findByText('Second', { selector: '.pill.done' });
  expect(picked.closest('.past')).toHaveTextContent('Which?');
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
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  expect((await screen.findByRole('img', { name: /thumbs up/i })).closest('.past')).toHaveTextContent(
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
  expect(await screen.findByText('First', { selector: '.pill.done' })).toBeVisible();
  view.rerender(
    <QueryClientProvider client={client}>
      <ConversationReviews gameId="g" ticket="12" creatorId="owner" />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('article', { name: 'Which?' })).toHaveClass('rv');
  expect(screen.queryByText('First', { selector: '.pill.done' })).toBeNull();
});

it('sends the option selected directly in the chat card', async () => {
  show({ commands: [command] });
  const choice = await screen.findByRole('button', { name: 'B, thumbs up' });
  fireEvent.click(choice);
  expect(choice).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByText('Second', { selector: '.pill.done' })).toBeVisible();
});

it('keeps a session-only answer on its own ticket history row', async () => {
  sessionStorage.setItem(
    scopedAnswerKey('owner', 'session'),
    JSON.stringify([{ command, review: { likes: ['b'], dislikes: [], optionId: 'b', choice: 'Picked Second' } }]),
  );
  show({});
  const picked = await screen.findByText('Second', { selector: '.pill.done' });
  expect(picked).toHaveClass('pill', 'done');
  expect(picked.closest('.past')).toHaveTextContent('Which?');
  expect(within(screen.getByLabelText('Reviews')).getAllByText('Second', { selector: '.pill.done' })).toHaveLength(1);
});
