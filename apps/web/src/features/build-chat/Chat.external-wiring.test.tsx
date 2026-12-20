import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { Chat } from './Chat';
import { buildChatJob } from './test-fixtures';

const capture = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat: () => () => {},
}));
vi.mock('./Conversation', () => ({
  Conversation: ({ composer }: { composer: unknown }) => {
    capture(composer);
    return null;
  },
}));

it('keeps dictation available while preventing live voice from starting an untracked integration', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          draft={{
            gameId: 'g_1',
            branchId: 'main',
            title: 'Imported',
            scopeKey: 'upstream-123',
          }}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(capture).toHaveBeenCalled());
  expect(capture.mock.lastCall?.[0]).toMatchObject({
    placeholder: 'Message the agent',
    voiceTarget: undefined,
    dictationTarget: { kind: 'edit', game_id: 'g_1' },
  });
});

it('keeps active integration follow-ups on the terminal-checked text path', async () => {
  const job = buildChatJob({ id: 'j_1', gameId: 'g_1', creatorId: 'creator', aiurIssueNumber: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          job={job}
          jobId={job.id}
          draft={{ gameId: 'g_1', branchId: 'main', title: 'Imported', scopeKey: 'upstream-123' }}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(capture.mock.lastCall?.[0]).toMatchObject({
      voiceTarget: undefined,
      dictationTarget: { kind: 'edit', job_id: 'j_1' },
    }),
  );
});

it('blocks sending and live voice while the current job is still being checked', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat draft={{ gameId: 'g_1', branchId: 'main', title: 'Forest' }} awaitingAdmittedJob onBack={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(capture.mock.lastCall?.[0]).toMatchObject({ sendDisabled: true, voiceTarget: undefined }));
});
