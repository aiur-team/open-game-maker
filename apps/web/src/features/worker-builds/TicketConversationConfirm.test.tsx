import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  attachImage,
  chatComposer,
  confirmSignIn,
  draftText,
  owner,
  posts,
  server,
  signInStep,
  stubApi,
  tapMicrophone,
} from '../build-chat/chat-confirmation.testing';
import { enterComposerText } from '../build-chat/composer.testing';
import { buildChatJob } from '../build-chat/test-fixtures';
import { TicketConversation } from './TicketConversation';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../build-chat/chat-confirmation.testing')).auth,
}));
vi.mock('../build-chat/stream', async (original) => ({
  ...(await original<typeof import('../build-chat/stream')>()),
  subscribeChat: () => () => {},
}));

const path = '/games/game/tickets/12/conversation';
const draft = 'Use the taller gate';
const request = {
  ticket: '12',
  job_id: null,
  command_id: 'c',
  decision_id: 'gate',
  version: 1,
  title: 'Gate',
  question: 'Which gate fits the wall?',
  blocking: false,
  opened_at: '2026-12-21T00:00:00Z',
  options: [
    { id: 'a', label: 'Oak' },
    { id: 'b', label: 'Iron' },
  ],
};
const messageBar = () => document.querySelector('.fixbar')!;

function openTicket({
  proof,
  pending = false,
  asks = false,
  building = false,
}: {
  proof: boolean;
  pending?: boolean;
  /** The task has a request that waits on the creator. */
  asks?: boolean;
  /** The task's build is running, so the window shows that build's chat. */
  building?: boolean;
}) {
  const messages: { id: string; text: string; actor?: 'creator'; pending?: boolean }[] = [
    { id: 'm1', text: 'Placing the gate', ...(pending && { actor: 'creator', pending }) },
  ];
  stubApi(
    ({ method, path: requested, body }) => {
      if (requested === `${path}/uploads`) return { id: 'a_1', kind: 'image', name: 'shot.png' };
      if (requested === '/me') return { user: owner, capability: 'creator', platformRole: 'none' };
      if (requested === '/games') return { games: [] };
      if (requested.endsWith('/detail')) return { title: 'Gate', status: 'working', media: [], timeline: [] };
      if (requested === '/games/game/commands') return { commands: asks ? [request] : [] };
      if (requested !== path) return {};
      if (method !== 'POST') return { messages, workerUnavailable: false };
      messages.push({ id: 'm2', text: (body as { text: string }).text, actor: 'creator' });
      messages.push({ id: 'm3', text: 'The taller gate is in' });
      return { status: 'sent' };
    },
    { proof },
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Gate' }}
        creatorId={owner.id}
        jobs={building ? [buildChatJob({ gameId: 'game', creatorId: owner.id, aiurIssueNumber: 12 })] : undefined}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return { poll: () => client.refetchQueries({ queryKey: ['ticket-conversation'] }) };
}

/** The message bar waits until the window knows whether a build is behind the task. */
const messageBarReady = () => waitFor(() => expect(chatComposer()).not.toBeNull());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Each test is a new tab: a message left half written is kept in this one (#3972).
  sessionStorage.clear();
});

it('keeps the draft and the conversation when the sign-in goes missing, and sends after confirming', async () => {
  const { poll } = openTicket({ proof: true });
  await screen.findByText('Placing the gate');
  await messageBarReady();
  const composer = chatComposer();
  const send = enterComposerText(draft);
  server.proof = false;
  await poll();
  // The refused poll must not take the composer away, nor interrupt whoever is typing in it.
  expect(chatComposer()).toBe(composer);
  expect(draftText()).toBe(draft);
  expect(screen.getByText('Placing the gate')).toBeVisible();
  expect(screen.queryByText('Could not load this conversation.')).toBeNull();
  expect(signInStep()).toBeNull();

  fireEvent.click(send);
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  await confirmSignIn('Confirm and send');
  expect(await screen.findByText('The taller gate is in')).toBeVisible();
  const [refused, delivered] = posts(path).map(({ body }) => body);
  expect(refused).toMatchObject({ text: draft });
  expect(delivered).toEqual(refused);
  await waitFor(() => expect(draftText()).toBe(''));
  expect(server.signInPage).toBe(0);
});

it('keeps an attached image through the confirmation', async () => {
  openTicket({ proof: true });
  await screen.findByText('Placing the gate');
  await messageBarReady();
  const file = await attachImage();
  server.proof = false;
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(chatComposer().attachments).toEqual([{ name: file.name, file }]);
  expect(posts(path)).toHaveLength(0);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(path)).toHaveLength(1));
  expect(posts(path)[0]!.body).toMatchObject({ text: draft, attachments: ['a_1'] });
  expect(posts(`${path}/uploads`).map(({ body }) => body)).toEqual([file, file]);
  await waitFor(() => expect(chatComposer().attachments).toHaveLength(0));
  expect(server.signInPage).toBe(0);
});

it('asks at once when the conversation cannot open, and only once', async () => {
  const { poll } = openTicket({ proof: false });
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('Could not load this conversation.')).toBeVisible();
  await poll();
  expect(signInStep()).toBeNull();

  // A message still works from here: sending asks again.
  await waitFor(() => expect(chatComposer()?.onSend).toBeTypeOf('function'));
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  await confirmSignIn('Confirm and send');
  expect(await screen.findByText('The taller gate is in')).toBeVisible();
  expect(server.signInPage).toBe(0);
});

it('reads the conversation once the sign-in is confirmed', async () => {
  openTicket({ proof: false });
  await confirmSignIn('Confirm');
  expect(await screen.findByText('Placing the gate')).toBeVisible();
  expect(posts(path)).toHaveLength(0);
});

it('says the conversation is loading, not that it failed, while it is read after the sign-in', async () => {
  openTicket({ proof: false });
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  const answer = globalThis.fetch;
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal('fetch', async (...request: Parameters<typeof fetch>) => {
    if (server.proof && String(request[0]).endsWith(path)) await held;
    return answer(...request);
  });
  await confirmSignIn('Confirm');
  expect(await screen.findByText('Loading conversation…')).toBeVisible();
  expect(screen.queryByText('Could not load this conversation.')).toBeNull();
  release();
  expect(await screen.findByText('Placing the gate')).toBeVisible();
});

it('confirms before resending an unconfirmed message under its own id', async () => {
  openTicket({ proof: true, pending: true });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  await messageBarReady();
  enterComposerText(draft);
  server.proof = false;
  fireEvent.click(retry);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(path)).toHaveLength(2));
  expect(posts(path)[1]!.body).toEqual({ text: 'Placing the gate', id: 'm1' });
  expect(draftText()).toBe(draft);
  expect(server.signInPage).toBe(0);
});

it('asks for a refused microphone in the ticket chat', async () => {
  openTicket({ proof: true });
  await screen.findByText('Placing the gate');
  await waitFor(() => expect(chatComposer()?.adapters.dictation).toBeDefined());
  enterComposerText(draft);
  server.proof = false;
  tapMicrophone();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe(draft);
  expect(posts(path)).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});

// The open request covers the message bar, and with it the step that says what the message needs.
it('folds an open request out of the way of the sign-in step', async () => {
  openTicket({ proof: true, pending: true, asks: true });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  await waitFor(() => expect(messageBar()).toHaveClass('open'));
  server.proof = false;
  fireEvent.click(retry);
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(messageBar()).not.toHaveClass('open');
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(path)).toHaveLength(2));
});

it('opens the waiting request as usual when the sign-in was needed to read it', async () => {
  openTicket({ proof: false, asks: true });
  await confirmSignIn('Confirm');
  expect(await screen.findAllByText(request.question)).not.toHaveLength(0);
  await waitFor(() => expect(messageBar()).toHaveClass('open'));
});

// The build's chat confirms its own messages. The task's messages beside them must not wait on a step nobody sees.
it('asks for the task’s own message while its build’s chat is open', async () => {
  openTicket({ proof: true, pending: true, building: true });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  server.proof = false;
  fireEvent.click(retry);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(path)).toHaveLength(2));
  expect(signInStep()).toBeNull();
});
