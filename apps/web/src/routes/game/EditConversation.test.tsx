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

// Kevin (#2954 r3): "delete sun button" from the in-game chat sheet.
it('opens the in-game chat without a model settings orb', () => {
  const queryClient = new QueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <GameEditWorkspace
        editing
        game={<div />}
        conversation={{
          gameId: 'game',
          branchId: 'main',
          title: 'Game',
          onAdmitted: () => {},
          reading: 'inline',
          job: buildChatJob(),
        }}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(screen.getByRole('textbox', { name: 'Draft' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Model and effort settings' })).toBeNull();
  expect(chatProps.mock.lastCall![0].headerActions).toBeUndefined();
});

/* #3499: the coming-soon page opens its drawer on the creator's first message; admitting its job counts as that send. */
it('reports every send attempt, admitted or refused, as the creator sending', () => {
  chatProps.mockClear();
  const admitted = vi.fn();
  const sent = vi.fn();
  render(
    <EditConversation
      gameId="game"
      branchId="main"
      title="Game"
      onAdmitted={admitted}
      onSent={sent}
      reading="inline"
    />,
  );
  const props = chatProps.mock.lastCall![0];
  expect(props.onAdmitted).toBe(admitted);
  // A refused first send still opens the drawer, so its offer or error has the glass behind it.
  expect(props.onAttempt).toBe(sent);
});
