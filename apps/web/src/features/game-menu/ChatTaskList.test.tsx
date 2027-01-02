import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChatTaskList } from './ChatTaskList';

const work = vi.hoisted(() => ({ value: { work: [], loading: false, error: false } }));
vi.mock('../worker-builds/useOpenWork', async (original) => ({
  ...(await original<object>()),
  useOpenWork: () => work.value,
}));
vi.mock('../worker-builds/useWorkers', () => ({ useWorkers: () => ({ workers: [], loading: false, unread: false }) }));
vi.mock('../worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], loading: false, error: false }),
}));
vi.mock('../worker-builds/useWorkerReviews', () => ({ useWorkerReviews: () => ({ reviews: [] }) }));
vi.mock('./useTasks', () => ({ useTasks: () => ({ tasks: [] }) }));
vi.mock('./useTaskImages', () => ({ useTaskImages: () => new Map() }));
vi.mock('../../routes/games/useGames', () => ({ useGames: () => ({ data: [] }) }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));

const list = (over: Partial<Parameters<typeof ChatTaskList>[0]> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatTaskList
        {...{ gameId: 'g_1', viewerId: 'u1', turns: [], jobs: new Map(), loading: false, historyError: false }}
        reload={() => {}}
        onOpenJob={() => {}}
        {...over}
      />
    </QueryClientProvider>,
  );

it('says there are no tasks only once every list is read', () => {
  work.value = { work: [], loading: true, error: false };
  list();
  expect(screen.queryByText('No tasks in this game')).toBeNull();
  work.value = { work: [], loading: false, error: false };
  list();
  expect(screen.getByText('No tasks in this game')).toBeVisible();
});

it('says so when the chat could not be read, and reads it again', () => {
  const reload = vi.fn();
  list({ historyError: true, reload });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load every task');
  expect(screen.queryByText('No tasks in this game')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(reload).toHaveBeenCalledOnce();
});
