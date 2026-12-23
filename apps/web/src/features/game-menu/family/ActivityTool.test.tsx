import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useConversation } from '../../build-chat/conversation';
import { ActivityTool } from './ActivityTool';

vi.mock('./useActivity', () => ({
  useActivity: () => ({
    rows: [
      { key: 'g1:7', ticket: '7', title: 'Fix door angles', state: 'work', jobId: 'j_7' },
      { key: 'job:j_8', title: 'Paint the gate', state: 'work', jobId: 'j_8' },
    ],
    queued: new Set(),
    loading: false,
    error: false,
    creatorId: 'owner',
  }),
}));
vi.mock('../../build-chat/jobs', () => ({ useMyJobs: () => ({ jobs: [] }), isTerminal: () => false }));
vi.mock('../../worker-builds/usePastTickets', () => ({ usePastTickets: () => ({ tickets: [], error: false }) }));

beforeEach(() => useConversation.getState().close());
afterEach(cleanup);

const tap = (title: string) => {
  render(
    <MemoryRouter>
      <ActivityTool gameId="g1" />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: new RegExp(title, 'u') }));
  return useConversation.getState();
};

// Kevin 2026-12-22: "any time a ticket is clicked on within any context, the same message, chat, and the same ticket
// information". The row carries a build too, but the task is what opens.
it('opens a task’s own window from the game menu, for the account that tapped it', () => {
  expect(tap('Fix door angles')).toMatchObject({
    task: { gameId: 'g1', ticket: '7', title: 'Fix door angles' },
    taskOwner: 'owner',
    jobId: undefined,
  });
});

it('opens the build’s chat while it has no task yet', () => {
  expect(tap('Paint the gate')).toMatchObject({ jobId: 'j_8', task: undefined });
});
