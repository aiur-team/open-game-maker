import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { command } from './command-review-fixture';
import { TicketConversation } from './TicketConversation';
import { ReviewInbox } from './ReviewInbox';
import { rememberScopedAnswer } from './useAnsweredReviews';
import { clearHistorySending } from './useHistorySending';

const principal = vi.hoisted(() => ({ id: 'owner', sessionId: 'session' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: principal.id }, session: { id: principal.sessionId } } }),
}));
vi.mock('./TicketScenes', () => ({ TicketScenes: () => null }));

const core = { ...command, source: 'core' as const, daemon: 'pc' as const };
const ticket = { source: 'core' as const, daemon: 'pc' as const, ticket: '12', title: 'Build' };
const message = {
  text: 'Creator review:\nLiked First',
  actor: 'creator' as const,
  review: { decisionId: 'old', version: 1, selectedLabel: 'First' },
};

afterEach(() => {
  cleanup();
  clearHistorySending();
  principal.id = 'owner';
  principal.sessionId = 'session';
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function installResponses(messages: unknown[], commands: unknown[], answerGate?: Promise<void>, keepCommands = false) {
  let answered = false;
  const state = { answerStarted: false, answerFinished: false };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url);
      if (path.includes('/answer') && init?.method === 'POST') {
        answered = true;
        state.answerStarted = true;
        if (answerGate) await answerGate;
        state.answerFinished = true;
      }
      const body = path.includes('/conversation')
        ? { messages, workerUnavailable: false }
        : path.includes('/me/core-commands')
          ? { commands: answered && !keepCommands ? [] : commands, targets: [] }
          : { status: 'answered' };
      return new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json', 'x-ogm-user-id': 'owner' },
      });
    }),
  );
  return state;
}

function show() {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

it('renders persisted core choices and only this ticket and daemon’s open decision', async () => {
  const answered = { ...core, decision_id: 'ambiguous', version: 3 };
  rememberScopedAnswer('owner', 'session', answered, { likes: ['b'], dislikes: [], choice: 'Picked Second' });
  const ambiguous = {
    text: 'Creator review: complex answer',
    actor: 'creator',
    review: { decisionId: 'ambiguous', version: 3 },
  };
  installResponses(
    [message, ambiguous],
    [
      core,
      { ...core, title: 'Other daemon', daemon: undefined },
      { ...core, title: 'Other ticket', ticket: '13' },
      { ...answered, title: 'Already answered' },
      { ...core, decision_id: 'old', version: 1, title: 'Stale answer' },
    ],
  );
  const view = show();
  expect(await screen.findByText('Picked First')).toHaveClass('ogm-status-done');
  expect(screen.getByText('Picked Second')).toHaveClass('ogm-status-done');
  expect(await screen.findByRole('region', { name: 'Choose' })).toHaveAttribute('data-decision-pending');
  expect(screen.queryByRole('region', { name: 'Other daemon' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Other ticket' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Already answered' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Stale answer' })).toBeNull();
  principal.sessionId = 'new-session';
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText('Picked First');
  expect(screen.queryByText('Picked Second')).toBeNull();
});

it('keeps an answer in core ticket history when the open command disappears during refresh', async () => {
  installResponses([message], [core]);
  const view = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(screen.getAllByText('Picked First')).toHaveLength(2));
  expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull();
  view.unmount();
  show();
  await waitFor(() => expect(screen.getAllByText('Picked First')).toHaveLength(2));
  expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull();
});

it('retains an in-flight core answer when both feeds refresh before the response', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const messages: unknown[] = [];
  const state = installResponses(messages, [core], gate);
  const view = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  await act(() => view.client.refetchQueries({ queryKey: ['creator-commands', 'owner', 'core', 'session'] }));
  await waitFor(() =>
    expect(view.client.getQueryData(['creator-commands', 'owner', 'core', 'session'])).toMatchObject({ commands: [] }),
  );
  expect(screen.getByRole('region', { name: 'Choose' })).toBeVisible();
  messages.push({ ...message, review: { decisionId: 'd', version: 2, selectedLabel: 'First' } });
  await act(() => view.client.refetchQueries({ queryKey: ['ticket-conversation', 'owner', 'core:pc', '12'] }));
  expect(await screen.findByText('Picked First')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull();
  await act(async () => finish());
  await waitFor(() => expect(screen.getAllByText('Picked First')).toHaveLength(1));
  expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull();
});

it('does not carry an in-flight answer into another session with the same decision', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const state = installResponses([], [core], gate, true);
  const view = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  view.client.setQueryData(['creator-commands', 'owner', 'core', 'new-session'], { commands: [core], targets: [] });
  principal.sessionId = 'new-session';
  view.rerender(
    <QueryClientProvider client={view.client}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(view.client.getQueryData(['creator-commands', 'owner', 'core', 'new-session'])).toBeDefined(),
  );
  await act(async () => finish());
  await waitFor(() => expect(state.answerFinished).toBe(true));
  expect(screen.queryByText('Picked First')).toBeNull();
  expect(screen.getByRole('button', { name: 'Pick A: First' })).toBeEnabled();
});

it('keeps a just-answered core choice in memory when session storage is unavailable', async () => {
  const second = { ...core, decision_id: 'second', title: 'Second decision', question: 'Another choice?' };
  installResponses([], [core, second], undefined, true);
  show();
  const first = await screen.findByRole('region', { name: 'Choose' });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage unavailable');
  });
  fireEvent.click(within(first).getByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  expect(await screen.findByText('Picked First')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Choose' })).toBeNull());
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Second decision' })).getByRole('button', { name: 'Pick A: First' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(screen.getAllByText('Picked First')).toHaveLength(2));
});

it('keeps a pending send locked when leaving and reopening the ticket', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const state = installResponses([], [core], gate, true);
  const view = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  view.unmount();
  show();
  expect(await screen.findByRole('button', { name: 'Pick A: First' })).toBeDisabled();
  await act(async () => finish());
  await waitFor(() => expect(state.answerFinished).toBe(true));
  expect(await screen.findByText('Picked First')).toBeVisible();
});

it('keeps the same pending decision locked when opening it in the review inbox', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const state = installResponses([], [core], gate, true);
  const view = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Pick A: First' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send choice' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  view.unmount();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewInbox
        commands={[core]}
        reviews={[]}
        initialCommand={core}
        creatorId="owner"
        answerScope={{ scope: 'all', games: [], creatorId: 'owner', sessionId: 'session', includeLedger: true }}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Pick A: First' })).toBeDisabled();
  await act(async () => finish());
  expect(await screen.findByText('Picked First')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Pick A: First' })).toBeNull();
});

it('does not guess a picked choice for an ambiguous persisted core review', async () => {
  installResponses(
    [{ text: 'Creator review: complex answer', actor: 'creator', review: { decisionId: 'old', version: 1 } }],
    [],
  );
  show();
  await screen.findByText('Creator review: complex answer');
  expect(screen.queryByText(/^Picked /)).toBeNull();
});

it('keeps missing and unsupported playable core decisions pending without answer controls', async () => {
  const missing = {
    ...core,
    decision_id: 'missing',
    title: 'Missing media',
    options: core.options.map((option) => ({ ...option, media: undefined })),
  };
  const playable = {
    ...core,
    decision_id: 'playable',
    title: 'Playable',
    options: core.options.map((option) => ({ ...option, playable: { scenario: 'forest' } })),
  };
  installResponses([], [missing, playable]);
  show();
  expect(await screen.findByRole('region', { name: 'Missing media' })).toHaveAttribute('data-decision-pending');
  expect(screen.getByRole('region', { name: 'Playable' })).toHaveAttribute('data-decision-pending');
  expect(screen.getByText('The playable preview is unavailable.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Pick A: First' })).toBeNull();
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
});
