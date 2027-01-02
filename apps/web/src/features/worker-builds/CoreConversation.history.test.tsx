import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { command } from './command-review-fixture';
import { TicketConversation } from './TicketConversation';
import { ReviewInbox } from './ReviewInbox';
import { rememberScopedAnswer } from './useAnsweredReviews';
import { clearHistorySending } from './useHistorySending';
import { commandReviewKey } from './review-row-key';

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

async function openPick(question = 'Which?') {
  fireEvent.click(
    within(await screen.findByRole('article', { name: question })).getByRole('button', { name: 'A, thumbs up' }),
  );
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
  expect(await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' })).toHaveClass('ogm-status-done');
  expect(screen.getByText('Second', { selector: '.ogm-status-done, .pill.done' })).toHaveClass('pill', 'done');
  expect(await screen.findByRole('article', { name: 'Which?' })).toHaveClass('rv');
  expect(screen.getAllByRole('article', { name: 'Which?' })).toHaveLength(1);
  principal.sessionId = 'new-session';
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={ticket} creatorId="owner" onClose={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' });
  expect(screen.queryByText('Second', { selector: '.ogm-status-done, .pill.done' })).toBeNull();
});

it('keeps a delivered core rejection anchored, expandable, and replyable with its red verdict', async () => {
  rememberScopedAnswer('owner', 'session', core, {
    likes: [],
    dislikes: [{ option_id: 'a', reason: 'Use another version' }],
    choice: 'Thumbs down',
  });
  installResponses(
    [
      {
        text: 'Creator review:\nDisliked First: Use another version',
        actor: 'creator',
        review: { decisionId: core.decision_id, version: core.version },
      },
    ],
    [],
  );
  const { container } = show();
  const verdict = await screen.findByRole('img', { name: 'Thumbs down' });
  expect(verdict.closest('.pill')).toHaveClass('fail');
  const source = container.ownerDocument.querySelector(`[id$="${commandReviewKey(core)}"]`);
  expect(source).toContainElement(verdict);
  fireEvent.click(verdict.closest('button')!);
  const card = await screen.findByRole('article', { name: core.question });
  expect(card).toHaveTextContent('Use another version');
  fireEvent.click(within(card).getByRole('button', { name: 'Reply to this review' }));
  expect(screen.getByText(core.question, { selector: '.re-q .re-t' })).toBeVisible();
});

it('keeps an answer in core ticket history when the open command disappears during refresh', async () => {
  installResponses([message], [core]);
  const view = show();
  await openPick();
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(screen.getAllByText('First', { selector: '.ogm-status-done, .pill.done' })).toHaveLength(2),
  );
  expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull();
  view.unmount();
  show();
  await waitFor(() =>
    expect(screen.getAllByText('First', { selector: '.ogm-status-done, .pill.done' })).toHaveLength(2),
  );
  expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull();
});

it('retains an in-flight core answer when both feeds refresh before the response', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const messages: unknown[] = [];
  const state = installResponses(messages, [core], gate);
  const view = show();
  await openPick();
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  await act(() => view.client.refetchQueries({ queryKey: ['creator-commands', 'owner', 'core', 'session'] }));
  await waitFor(() =>
    expect(view.client.getQueryData(['creator-commands', 'owner', 'core', 'session'])).toMatchObject({ commands: [] }),
  );
  expect(screen.getByRole('article', { name: 'Which?' })).toBeVisible();
  messages.push({ ...message, review: { decisionId: 'd', version: 2, selectedLabel: 'First' } });
  await act(() => view.client.refetchQueries({ queryKey: ['ticket-conversation', 'owner', 'core:pc', '12'] }));
  expect(await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeVisible();
  expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull();
  await act(async () => finish());
  await waitFor(() =>
    expect(screen.getAllByText('First', { selector: '.ogm-status-done, .pill.done' })).toHaveLength(1),
  );
  expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull();
});

it('does not carry an in-flight answer into another session with the same decision', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const state = installResponses([], [core], gate, true);
  const view = show();
  await openPick();
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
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
  expect(screen.queryByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeNull();
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled();
});

it('keeps a just-answered core choice in memory when session storage is unavailable', async () => {
  const second = { ...core, decision_id: 'second', title: 'Second decision', question: 'Another choice?' };
  installResponses([], [core, second], undefined, true);
  show();
  await screen.findByRole('article', { name: 'Which?' });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage unavailable');
  });
  await openPick();
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  expect(await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('article', { name: 'Which?' })).toBeNull());
  await openPick('Another choice?');
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(screen.getAllByText('First', { selector: '.ogm-status-done, .pill.done' })).toHaveLength(2),
  );
});

it.each(['ticket', 'inbox'] as const)('keeps a pending send locked when reopening the %s', async (destination) => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const state = installResponses([], [core], gate, true);
  const view = show();
  await openPick();
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(state.answerStarted).toBe(true));
  view.unmount();
  if (destination === 'ticket') show();
  else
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
  const button = 'A, thumbs up';
  expect(await screen.findByRole('button', { name: button })).toBeDisabled();
  await act(async () => finish());
  await waitFor(() => expect(state.answerFinished).toBe(true));
  if (destination === 'ticket')
    expect(await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeVisible();
  else {
    const row = await screen.findByText(core.title, { selector: '.worker-review-answered strong' });
    expect(row).toBeVisible();
    expect(document.querySelectorAll('.worker-review-answered')).toHaveLength(1);
    expect(await screen.findByText('0 left')).toBeVisible();
  }
  expect(screen.queryByRole('button', { name: button })).toBeNull();
});

it('does not guess a picked choice for an ambiguous persisted core review', async () => {
  installResponses(
    [
      message,
      { text: 'Creator review: complex answer', actor: 'creator', review: { decisionId: 'ambiguous', version: 1 } },
    ],
    [],
  );
  show();
  const ambiguous = await screen.findByText('Creator review: complex answer');
  expect(within(ambiguous).queryByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeNull();
  expect(await screen.findByText('First', { selector: '.ogm-status-done, .pill.done' })).toBeVisible();
});

it.each([
  ['nothing to show', undefined],
  ['only slices, which it cannot play', { scenario: 'forest', seconds: 8 }],
])('keeps a core decision with %s pending without answer controls', async (_what, playable) => {
  const options = core.options.map((option) => ({ ...option, media: undefined, playable }));
  const missing = { ...core, options };
  installResponses([], [missing]);
  show();
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
});

// #5035: one choice that could not be played took the whole card away.
it('keeps the question, the choices and the answer when a choice cannot be played', async () => {
  const [first, ...others] = core.options;
  const slice = { ...first!, media: undefined, playable: { scenario: 'forest', seconds: 8 } };
  const playable = { ...core, options: [slice, ...others] };
  installResponses([], [playable]);
  const { container } = show();
  expect(await screen.findByText(core.question)).toBeVisible();
  for (const { label } of others) expect(screen.getByRole('img', { name: label })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Open A: First' })).toBeVisible();
  expect(container.querySelector('.review-deck-playable')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  expect(await screen.findByRole('button', { name: 'Send review' })).toBeEnabled();
});

// #5035: a core request named no game, so none of its choices could be played.
it('plays the game that the choice names', async () => {
  const [first, ...others] = core.options;
  const slice = { ...first!, playable: { scenario: 'forest', seconds: 8, game: 'g_42' } };
  installResponses([], [{ ...core, options: [slice, ...others] }]);
  const { container } = show();
  fireEvent.click(await screen.findByRole('button', { name: 'Open A: First' }));
  await waitFor(() => expect(document.querySelector('.review-deck-playable')).not.toBeNull());
  expect(container).toBeVisible();
  const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
  expect(asked).toContainEqual(expect.stringContaining('/games/g_42/'));
});
