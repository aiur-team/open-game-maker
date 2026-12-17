import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { EditConversation } from './EditConversation';
import { GameEditWorkspace } from './EditWorkspace';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../../lib/api/client', () => ({ api: vi.fn().mockResolvedValue({ configuredRoutes: null }) }));
const chatProps = vi.hoisted(() => vi.fn());
vi.mock('../../features/build-chat/Chat', () => ({
  Chat: (props: { dictationTarget?: object; headerActions?: ReactNode }) => {
    chatProps(props);
    return (
      <>
        <output>{JSON.stringify(props.dictationTarget)}</output>
        <textarea aria-label="Draft" />
        {props.headerActions}
      </>
    );
  },
}));

it('authorizes transcription against the game before a build job exists', () => {
  render(<EditConversation gameId="game" branchId="main" title="Game" onAdmitted={() => {}} reading="inline" />);
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({
    kind: 'edit',
    game_id: 'game',
    creator_id: 'creator',
    session_id: expect.any(String),
  });
});

it('keeps a finished ticket separate from a new message and voice target', () => {
  chatProps.mockClear();
  const ticketJob = buildChatJob({ state: 'done' });
  render(
    <EditConversation
      gameId="game"
      branchId="main"
      title="Game"
      ticketJob={ticketJob}
      completedJobId={ticketJob.id}
      onAdmitted={() => {}}
      reading="inline"
    />,
  );
  const props = chatProps.mock.lastCall![0];
  expect(props.ticketJob).toBe(ticketJob);
  expect(props.job).toBeUndefined();
  expect(props.dictationTarget).not.toHaveProperty('job_id');
});

it('keeps the composer waiting while the current job list is unchecked', () => {
  chatProps.mockClear();
  render(
    <EditConversation gameId="game" branchId="main" title="Game" checkingJobs onAdmitted={() => {}} reading="inline" />,
  );
  expect(chatProps.mock.lastCall![0].awaitingAdmittedJob).toBe(true);
});

it('dismisses the portaled settings sheet when the editor becomes a hidden underlay', () => {
  const queryClient = new QueryClient();
  const conversation = {
    gameId: 'game',
    branchId: 'main',
    title: 'Game',
    onAdmitted: () => {},
    reading: 'inline' as const,
    job: buildChatJob(),
  };
  const workspace = (suspendEditorPortals = false) => (
    <QueryClientProvider client={queryClient}>
      <GameEditWorkspace
        editing
        game={<div />}
        conversation={conversation}
        suspendEditorPortals={suspendEditorPortals}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(workspace());
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  const draft = screen.getByRole('textbox', { name: 'Draft' });
  fireEvent.change(draft, { target: { value: 'Keep the draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();

  rerender(workspace(true));
  expect(screen.queryByRole('dialog')).toBeNull();

  rerender(workspace());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
  expect(draft).toHaveValue('Keep the draft');
});
