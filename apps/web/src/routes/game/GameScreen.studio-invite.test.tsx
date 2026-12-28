import { host, readyPlayFrame, roomOverride, session } from './GameScreen.test.fixture';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { expect, it, vi } from 'vitest';

import { GameMenuProvider } from '../../app/GameMenu';
import { StudioMenu } from '../../app/StudioMenu';
import { GameScreen } from './GameScreen';

const checkpoint = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('./leave-save', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./leave-save')>()),
  useFinalNativeCheckpoint: () => ({ checkpoint, checkpointing: false, inProgress: { current: false } }),
}));
vi.mock('../games/useGames', () => ({ useGames: () => ({ data: [] }) }));
vi.mock('../../features/build-chat/jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/build-chat/jobs')>()),
  isTerminal: (value: string) => ['done', 'failed', 'cancelled'].includes(value),
  useMyJobs: () => ({ jobs: [], active: [], games: [{ id: 'game', title: 'Game', ownerId: 'owner' }] }),
  setJobPaused: vi.fn(),
}));
vi.mock('../../features/worker-builds/useWorkers', () => ({
  useWorkers: () => ({ workers: [], feeds: [], failed: [] }),
}));
vi.mock('../../features/worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: undefined, isError: false, isLoading: false }),
}));
vi.mock('../../features/worker-builds/useWorkerReviews', () => ({
  useWorkerReviews: () => ({ reviews: [], error: false, loading: false }),
}));
vi.mock('../../features/worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({ tickets: [], error: false, loading: false }),
}));
vi.mock('../../features/commands-inbox/commands', () => ({
  useCoreReviewCommands: () => ({ commands: [], targets: [], error: false, loading: false }),
  useCreatorReviewCommands: () => ({ commands: [], targets: [], error: false, loading: false }),
  useCreatorCommands: () => ({ commands: [], sessions: [] }),
}));
vi.mock('../../features/energy/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/energy/api')>()),
  useEnergy: () => ({ data: undefined }),
}));

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="route-search">{location.search}</output>
      <button type="button" onClick={() => navigate('/g/game?mode=play&v=side')}>
        Open side branch
      </button>
    </>
  );
}

function mockRoomRequests() {
  const created = {
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/v1/games/game/rooms') return Response.json(created);
      if (url === '/api/v1/rooms/room-1/invites?link=short')
        return Response.json({ url: 'https://maker.test/join/one', code: '0123' });
      return Response.json({});
    }),
  );
}

function studioGame(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/g/game?mode=play']}>
        <GameMenuProvider>
          <StudioMenu />
          <LocationProbe />
          <Routes>
            <Route path="/g/:gameId" element={<GameScreen />} />
          </Routes>
        </GameMenuProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

async function openInvite() {
  roomOverride.enabled = true;
  mockRoomRequests();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(studioGame(client));
  await readyPlayFrame();
  expect(host.mountGameFrame).toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(await screen.findByRole('button', { name: 'More' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  return () => view.rerender(studioGame(client));
}

it('shows the invitation after the final checkpoint activates the room', async () => {
  let finish!: (saved: boolean) => void;
  checkpoint.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  await openInvite();
  expect(screen.getByTestId('route-search')).not.toHaveTextContent('room=room-1');
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
  await act(async () => finish(true));
  await waitFor(() => expect(screen.getByTestId('route-search')).toHaveTextContent('room=room-1'));
  expect(await screen.findByText('0123')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Share link' })).toBeVisible();
});

it('discards a pending invitation if the player opens a different branch', async () => {
  let finish!: (saved: boolean) => void;
  checkpoint.mockReset();
  checkpoint.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  await openInvite();
  fireEvent.click(screen.getByRole('button', { name: 'Open side branch' }));
  await waitFor(() => expect(screen.getByTestId('route-search')).toHaveTextContent('v=side'));
  await act(async () => finish(true));
  expect(screen.getByTestId('route-search')).not.toHaveTextContent('room=room-1');
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share link' })).not.toBeInTheDocument();
});

it('discards a pending invitation if the signed-in account changes', async () => {
  let finish!: (saved: boolean) => void;
  checkpoint.mockReset();
  checkpoint.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  const rerender = await openInvite();
  act(() => {
    session.userId = 'other';
    rerender();
  });
  await act(async () => finish(true));
  expect(screen.getByTestId('route-search')).not.toHaveTextContent('room=room-1');
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share link' })).not.toBeInTheDocument();
});
