import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import {
  attachImage,
  chatComposer,
  confirmSignIn,
  draftText,
  posts,
  server,
  signInStep,
  stubApi,
  tapMicrophone,
} from '../build-chat/chat-confirmation.testing';
import { enterComposerText } from '../build-chat/composer.testing';
import type { StreamedChatMessage } from '../build-chat/stream';
import { ScopeChat } from './ScopeChat';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../build-chat/chat-confirmation.testing')).auth,
}));
const stream = vi.hoisted(() => ({ receive: undefined as ((message: StreamedChatMessage) => void) | undefined }));
vi.mock('../build-chat/stream', async (original) => ({
  ...(await original<typeof import('../build-chat/stream')>()),
  subscribeChat: (_id: string, _since: number, receive: (message: StreamedChatMessage) => void) => {
    stream.receive = receive;
    return () => {};
  },
}));

const chat = '/jobs/draft%3A1/chat';
const idea = 'A cozy bakery on a cloud';
const row = { id: 'b1', job_id: 'draft:1', at: '2026-12-21T00:00:00Z', actor: 'agent', kind: 'text' };

function openTalk({ proof }: { proof: boolean }) {
  let sent = 0;
  stubApi(
    ({ method, path, body }) => {
      if (path === '/game-drafts') return { draftId: 'draft-1', jobId: 'draft:1' };
      if (path === chat && method === 'POST')
        return { ...row, id: `y${(sent += 1)}`, actor: 'creator', text: (body as { text: string }).text };
      if (path === `${chat}/attachments`) return { id: 'a_1', kind: 'image', name: 'shot.png' };
      return { sessionId: 'draft-1', status: 'open', chatJobId: 'draft:1' };
    },
    { proof },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ScopeChat gameId="new-draft" choices={{ genre: 'Adventure', vibe: 'Cozy' } as never} canAnswerCommands />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The builder has joined and said something, then the session loses its proof. */
async function loseSignInAfter(message: Partial<StreamedChatMessage>) {
  openTalk({ proof: true });
  await waitFor(() => expect(stream.receive).toBeDefined());
  act(() => stream.receive!({ ...row, ...message } as StreamedChatMessage));
  await waitFor(() => expect(chatComposer().adapters.upload).toBeDefined());
  server.proof = false;
}

afterEach(() => {
  cleanup();
  stream.receive = undefined;
  vi.unstubAllGlobals();
});

it('confirms in Talk when the draft cannot open, and sends what was said meanwhile', async () => {
  openTalk({ proof: false });
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();

  // What is said without a draft waits in the conversation and asks for the sign-in again.
  fireEvent.click(enterComposerText(idea));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(screen.getByRole('log')).toHaveTextContent(idea);
  await confirmSignIn('Confirm');
  await waitFor(() => expect(posts(chat).map(({ body }) => body)).toEqual([{ text: idea }]));
  expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
  expect(server.signInPage).toBe(0);
});

it('keeps the draft message in Talk and sends it after confirming', async () => {
  await loseSignInAfter({ text: 'What should it feel like?' });
  fireEvent.click(enterComposerText(idea));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(idea);
  expect(screen.getByRole('log')).not.toHaveTextContent(idea);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(screen.getByRole('log')).toHaveTextContent(idea));
  expect(posts(chat).map(({ body }) => body)).toEqual([{ text: idea }, { text: idea }]);
  await waitFor(() => expect(draftText()).toBe(''));
  expect(server.signInPage).toBe(0);
});

it('keeps the draft and its image in Talk when reading the conversation is refused', async () => {
  await loseSignInAfter({ text: 'What should it feel like?' });
  const composer = chatComposer();
  const file = await attachImage();
  enterComposerText(idea);
  act(() => stream.receive!({ ...row, id: 'b2', text: 'Take your time.' } as StreamedChatMessage));
  // Typing is not interrupted: the step waits for the send.
  expect(await screen.findByRole('button', { name: 'Sign in again' })).toBeVisible();
  expect(signInStep()).toBeNull();
  expect(chatComposer()).toBe(composer);
  expect(composer.attachments).toEqual([{ name: file.name, file }]);
  fireEvent.click(enterComposerText(idea));
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(chat).map(({ body }) => body)).toEqual([{ text: idea, attachments: ['a_1'] }]));
  await waitFor(() => expect(draftText()).toBe(''));
  expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
  // The same conversation goes on: confirming must not start a new one.
  expect(screen.getByRole('log')).toHaveTextContent('What should it feel like?');
  expect(posts('/game-drafts')).toHaveLength(1);
  expect(server.signInPage).toBe(0);
});

it('confirms before sending a suggested reply', async () => {
  const command = { decision_id: '', question: '', options: [{ id: 'calm', label: 'Calm' }], status: 'open' };
  await loseSignInAfter({ text: 'What should it feel like?', command } as never);
  enterComposerText(idea);
  fireEvent.click(await screen.findByRole('button', { name: 'Calm' }));
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(chat).map(({ body }) => body)).toEqual([{ text: 'Calm' }, { text: 'Calm' }]));
  expect(draftText()).toBe(idea);
  expect(server.signInPage).toBe(0);
});

it("confirms before answering the builder's question", async () => {
  const command = {
    decision_id: 'd_1',
    question: 'Day or night?',
    options: [{ id: 'night', label: 'Night' }],
    status: 'open',
    version: 1,
  };
  await loseSignInAfter({ id: 'c_1', kind: 'command', command } as never);
  enterComposerText(idea);
  fireEvent.click(await screen.findByRole('button', { name: 'Night' }));
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts('/jobs/draft%3A1/commands/c_1/answer')).toHaveLength(2));
  expect(draftText()).toBe(idea);
  expect(server.signInPage).toBe(0);
});

it('asks for a refused microphone in Talk', async () => {
  await loseSignInAfter({ text: 'What should it feel like?' });
  enterComposerText(idea);
  tapMicrophone();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe(idea);
  expect(posts(chat)).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});
