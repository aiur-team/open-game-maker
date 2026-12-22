import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { chatComposer, draftText, owner, server, stubApi } from '../build-chat/chat-confirmation.testing';
import { enterComposerText } from '../build-chat/composer.testing';
import { inCall, startCall, voice, voiceToken } from '../build-chat/voice-call.testing';
import { TicketConversation } from './TicketConversation';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../build-chat/chat-confirmation.testing')).auth,
}));
vi.mock('@ogm/voice-client', async (original) => ({
  ...(await original<typeof import('@ogm/voice-client')>()),
  ...(await import('../build-chat/voice-call.testing')).voiceClient,
}));

type Answer = () => Promise<Response>;
const lost: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const says =
  (status: number, error: string): Answer =>
  async () =>
    Response.json({ error }, { status });

const chat = { messages: [{ id: 'm1', text: 'Placing the gate' }], workerUnavailable: false };
const issueUrl = 'https://github.com/example/game/issues/12';
const draft = 'Use the taller gate';
/** The screen hears of an answer a moment after the request ends. */
const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** Opens a task's chat, takes a call and leaves a message half written. `poll` asks for the chat and the task again. */
async function openTask() {
  stubApi(
    ({ path }) => {
      if (path.startsWith('/voice/')) return voiceToken;
      if (path === '/me') return { user: owner, capability: 'creator', platformRole: 'none' };
      if (path === '/games') return { games: [] };
      if (path.endsWith('/detail')) return { title: 'Gate', status: 'working', media: [], timeline: [], issueUrl };
      return path.endsWith('/conversation') ? chat : {};
    },
    { proof: true },
  );
  const answering = fetch;
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Gate' }}
        creatorId={owner.id}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  await screen.findByText('Placing the gate');
  // The message bar waits until it is known whether the task's build is running.
  await waitFor(() => expect(chatComposer()).not.toBeNull());
  const composer = chatComposer();
  await startCall(composer, () => settle(50));
  enterComposerText(draft);
  return {
    poll: async (answer: Answer = answering as Answer) => {
      vi.stubGlobal('fetch', answer);
      await act(() =>
        Promise.all(['ticket-conversation', 'task-detail'].map((name) => client.refetchQueries({ queryKey: [name] }))),
      );
      await settle();
    },
    expectOpen: () => {
      expect(chatComposer()).toBe(composer);
      expect(draftText()).toBe(draft);
      expect(inCall(composer)).toBe(true);
      expect(screen.getByText('Placing the gate')).toBeVisible();
    },
    expectClosed: () => {
      expect(chatComposer()).toBeNull();
      expect(voice.ended).toBe(1);
      expect(screen.queryByText('Placing the gate')).toBeNull();
    },
  };
}
const failure = () => screen.queryByText('Some messages could not be loaded.');
/** The issue link, which is on the Task tab. */
function issueLink() {
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  const link = screen.queryByRole('link', { name: 'Issue on GitHub' });
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  return link;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['the connection is lost', lost],
  ['the server fails', says(500, 'internal')],
  ['the task service is away', says(503, 'ticket_scope_unavailable')],
])('keeps the messages, the draft and the call while %s', async (_what, answer) => {
  const { poll, expectOpen } = await openTask();
  await poll(answer);
  expectOpen();
  expect(failure()).toBeVisible();
  await poll();
  expectOpen();
  expect(failure()).toBeNull();
  // Leaving the chat for the Task tab ends a call, so the link is looked for last.
  await poll(answer);
  expect(issueLink()).not.toBeNull();
});

it.each([401, 403, 404])(
  'closes the chat and ends the call when a poll is refused (%i), and a gap brings nothing back',
  async (status) => {
    const { poll, expectClosed } = await openTask();
    await poll(says(status, 'forbidden'));
    expectClosed();
    await poll(lost);
    expectClosed();
    expect(issueLink()).toBeNull();
  },
);

it('keeps the draft and the call when the connection goes while the sign-in has to be confirmed', async () => {
  const { poll, expectOpen } = await openTask();
  server.proof = false;
  await poll();
  expectOpen();
  await poll(lost);
  expectOpen();
});
