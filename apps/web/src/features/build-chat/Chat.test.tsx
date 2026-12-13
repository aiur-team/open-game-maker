import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Chat } from './Chat';
import { buildChatJob } from './test-fixtures';

vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: () => () => {},
}));

vi.mock('./voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./voice')>()),
  probeVoice: async () => ({ available: false }),
}));

vi.mock('../worker-builds/ConversationReviews', () => ({
  ConversationReviews: () => <p>Job review</p>,
}));

it('shows the editor transcript when the selected Reviews job finishes', () => {
  const client = new QueryClient();
  const job = buildChatJob();
  const renderChat = (listedJob?: typeof job) => (
    <QueryClientProvider client={client}>
      <Chat
        draft={{ gameId: job.gameId, branchId: job.branchId, title: 'Game' }}
        job={listedJob}
        onBack={() => {}}
        editor={{ open: true, onOpen() {}, header: null }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(renderChat(job));
  fireEvent.click(screen.getByRole('button', { name: 'Reviews' }));
  expect(screen.getByText('Job review')).toBeVisible();
  expect(screen.queryByRole('log')).not.toBeInTheDocument();

  rerender(renderChat());
  expect(screen.queryByRole('button', { name: 'Reviews' })).not.toBeInTheDocument();
  expect(screen.getByRole('log')).toBeVisible();

  rerender(renderChat(buildChatJob({ id: 'j_next', aiurIssueNumber: 58 })));
  expect(screen.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('log')).toBeVisible();
});
