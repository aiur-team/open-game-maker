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
import { TicketConversation } from './TicketConversation';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../build-chat/chat-confirmation.testing')).auth,
}));

const path = '/games/game/tickets/12/conversation';
const draft = 'Use the taller gate';

function openTicket({ proof, pending = false }: { proof: boolean; pending?: boolean }) {
  const messages: { id: string; text: string; actor?: 'creator'; pending?: boolean }[] = [
    { id: 'm1', text: 'Placing the gate', ...(pending && { actor: 'creator', pending }) },
  ];
  stubApi(
    ({ method, path: requested, body }) => {
      if (requested === `${path}/uploads`) return { id: 'a_1', kind: 'image', name: 'shot.png' };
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
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return { poll: () => client.refetchQueries({ queryKey: ['ticket-conversation'] }) };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps the draft and the conversation when the sign-in goes missing, and sends after confirming', async () => {
  const { poll } = openTicket({ proof: true });
  await screen.findByText('Placing the gate');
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
  await waitFor(() => expect(chatComposer().onSend).toBeTypeOf('function'));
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

it('confirms before resending an unconfirmed message under its own id', async () => {
  openTicket({ proof: true, pending: true });
  const retry = await screen.findByRole('button', { name: 'Retry' });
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
  await waitFor(() => expect(chatComposer().adapters.dictation).toBeDefined());
  enterComposerText(draft);
  server.proof = false;
  tapMicrophone();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe(draft);
  expect(posts(path)).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});
