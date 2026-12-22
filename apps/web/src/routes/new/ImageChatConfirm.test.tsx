import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  chatComposer,
  confirmSignIn,
  draftText,
  owner,
  posts,
  server,
  signInStep,
  stubApi,
  tapMicrophone,
} from '../../features/build-chat/chat-confirmation.testing';
import { enterComposerText } from '../../features/build-chat/composer.testing';
import { ImageChat } from './ImageChat';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../../features/build-chat/chat-confirmation.testing')).auth,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['logo', 'background'] as const)('asks for a refused microphone in the %s chat', async (kind) => {
  stubApi(() => ({}), { proof: false });
  const send = vi.fn();
  const target = {
    kind: 'scope',
    game_id: 'new-draft',
    session_id: 'new-draft',
    creator_id: owner.id,
  } as const;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ImageChat
        kind={kind}
        model={{ title: 'Cloud Bakery', turns: [], selected: undefined, retry: vi.fn(), select: vi.fn(), send }}
        preview={null}
        footer={null}
        dictationTarget={target}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(chatComposer().adapters.dictation).toBeDefined());
  enterComposerText('A red dragon');
  tapMicrophone();
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe('A red dragon');
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe('A red dragon');
  expect(send).not.toHaveBeenCalled();
  expect(posts('/voice/dictation-token')).toHaveLength(1);
  expect(server.signInPage).toBe(0);
});
