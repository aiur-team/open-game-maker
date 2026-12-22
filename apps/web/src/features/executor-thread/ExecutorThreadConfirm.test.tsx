import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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
import { ExecutorThread } from './ExecutorThread';
import { POLL_MS, useThreadPolling, useThreadStore } from './thread';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../build-chat/chat-confirmation.testing')).auth,
}));

const messages = '/me/executor/thread/messages';
const uploads = '/me/executor/thread/uploads';
const draft = 'Is the build done?';

function Thread() {
  useThreadPolling(owner.id, true, 'session');
  return <ExecutorThread creatorId={owner.id} title="Executor" context={{}} commands={[]} onOpenCommand={() => {}} />;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useThreadStore.setState({
    owner: undefined,
    journal: [],
    queued: [],
    local: [],
    after: 0,
    loaded: false,
    open: true,
  });
  stubApi(
    ({ method, path }) => {
      if (path === uploads) return { upload_id: 'up_1' };
      if (method === 'POST')
        return {
          message: { id: 'req_5', request_id: 5, role: 'operator', text: draft, attachments: [], delivery: 'queued' },
        };
      const replied = posts(messages).length > 0;
      return {
        messages: replied ? [{ id: 'pos_1', pos: 1, role: 'executor', text: 'Yes, it shipped', attachments: [] }] : [],
        next_after: replied ? 1 : 0,
        queued: [],
      };
    },
    { proof: false },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Thread />
    </QueryClientProvider>,
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('confirms in the Executor chat, sends the kept draft and shows the reply', async () => {
  await waitFor(() => expect(chatComposer().onSend).toBeTypeOf('function'));
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(messages)).toHaveLength(2));
  const [refused, delivered] = posts(messages).map(({ body }) => body);
  expect(delivered).toEqual(refused);
  await waitFor(() => expect(draftText()).toBe(''));
  expect(server.signInPage).toBe(0);
});

it('keeps an attached image through the confirmation', async () => {
  await waitFor(() => expect(chatComposer().onSend).toBeTypeOf('function'));
  const file = await attachImage();
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(chatComposer().attachments).toEqual([{ name: file.name, file }]);
  expect(posts(messages)).toHaveLength(0);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(posts(messages)).toHaveLength(1));
  expect(posts(messages)[0]!.body).toMatchObject({
    text: draft,
    attachments: [{ upload_id: 'up_1', kind: 'image', mime_type: 'image/png' }],
  });
  expect(posts(uploads).map(({ body }) => body)).toEqual([file, file]);
  await waitFor(() => expect(chatComposer().attachments).toHaveLength(0));
  expect(server.signInPage).toBe(0);
});

it('reads the thread again after the sign-in is confirmed', async () => {
  const reads = () => server.requests.filter(({ method }) => method === 'GET').length;
  await waitFor(() => expect(reads()).toBe(1));
  tapMicrophone();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  await act(() => vi.advanceTimersByTimeAsync(POLL_MS));
  expect(reads()).toBe(2);
});

it('asks for a refused call in the Executor chat and has voice ready for the next tap', async () => {
  await waitFor(() => expect(posts('/voice/token')).toHaveLength(1));
  expect(signInStep()).toBeNull();
  await expect(chatComposer().adapters.voice!.start({ onEnd: () => {}, initialText: draft })).rejects.toMatchObject({
    status: 401,
  });
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  await waitFor(() => expect(posts('/voice/token').at(-1)!.refused).toBe(false));
  expect(posts(messages)).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});

it('asks for a refused microphone in the Executor chat', async () => {
  await waitFor(() => expect(chatComposer().adapters.dictation).toBeDefined());
  enterComposerText(draft);
  tapMicrophone();
  await confirmSignIn('Confirm');
  await waitFor(() => expect(signInStep()).toBeNull());
  expect(draftText()).toBe(draft);
  expect(posts(messages)).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});
