import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  confirmSignIn,
  draftText,
  owner,
  posts,
  server,
  signInStep,
  stubApi,
} from '../../features/build-chat/chat-confirmation.testing';
import { enterComposerText } from '../../features/build-chat/composer.testing';
import { gameJobsQueryKey } from '../../features/build-chat/jobs';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { EditConversation } from './EditConversation';
import { useEditConversation } from './useEditConversation';

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  ...(await import('../../features/build-chat/chat-confirmation.testing')).auth,
}));
vi.mock('../../features/build-chat/stream', async (original) => ({
  ...(await original<typeof import('../../features/build-chat/stream')>()),
  subscribeChat: () => () => {},
}));

const draft = 'Make the door creak';
const sent = { id: 'm_1', job_id: 'j_1', at: '2026-12-21T00:00:00Z', actor: 'creator', kind: 'text', text: draft };

function Editor() {
  const { jobs: _jobs, ...conversation } = useEditConversation('g_1', 'main', true);
  return <EditConversation gameId="g_1" branchId="main" title="Goblin Cellar" reading="inline" {...conversation} />;
}

function openEditor({ proof }: { proof: boolean }) {
  const answers: Record<string, unknown> = {
    '/jobs?gameId=g_1': { jobs: [buildChatJob({ id: 'j_1', gameId: 'g_1', creatorId: owner.id })] },
    '/jobs/j_1/chat': sent,
  };
  stubApi(({ path }) => answers[path] ?? {}, { proof });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <Editor />
    </QueryClientProvider>,
  );
  return client;
}

const messages = () => posts('/jobs/j_1/chat').map(({ body }) => body);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('confirms when the running task could not be looked up, then sends the kept draft to that task', async () => {
  openEditor({ proof: false });
  const retry = await screen.findByRole('button', { name: 'Retry' });
  enterComposerText(draft);
  fireEvent.click(retry);
  await confirmSignIn('Confirm');
  await waitFor(() => expect(screen.queryByText(/current work/u)).toBeNull());
  expect(signInStep()).toBeNull();
  expect(draftText()).toBe(draft);
  fireEvent.click(enterComposerText(draft));
  await waitFor(() => expect(messages()).toEqual([{ text: draft }]));
  expect(posts('/jobs')).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});

it('keeps the running task open when looking it up again is refused, and confirms on the send', async () => {
  const client = openEditor({ proof: true });
  await waitFor(() => expect(client.getQueriesData({ queryKey: gameJobsQueryKey('g_1') })[0]?.[1]).toBeDefined());
  server.proof = false;
  await act(async () => {
    await client.refetchQueries({ queryKey: gameJobsQueryKey('g_1') });
    await new Promise((resolve) => setTimeout(resolve));
  });
  fireEvent.click(enterComposerText(draft));
  await screen.findByRole('heading', { name: 'Confirm your sign-in' });
  expect(draftText()).toBe(draft);
  await confirmSignIn('Confirm and send');
  await waitFor(() => expect(messages()).toEqual([{ text: draft }, { text: draft }]));
  expect(posts('/jobs')).toHaveLength(0);
  expect(server.signInPage).toBe(0);
});
