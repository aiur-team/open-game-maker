import { StrictMode, useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useNavigate } from 'react-router';
import { beforeAll, expect, it, vi } from 'vitest';
import { readEditTransition, rememberEditTransition } from '../games/edit-transition';

const music = vi.hoisted(() => ({ set: vi.fn() }));
const lifecycle = vi.hoisted(() => ({ mounts: 0, unmounts: 0 }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
let finish: (() => void) | undefined;
vi.mock('./GameScreen', () => ({
  GameScreen: ({ onEntryReady }: { onEntryReady(): void }) => {
    useEffect(() => {
      lifecycle.mounts += 1;
      return () => {
        lifecycle.unmounts += 1;
      };
    }, []);
    finish = onEntryReady;
    return <div>Editor frame</div>;
  },
}));
vi.mock('../games/GamesScreen', () => ({
  GamesScreen: ({ editLoading }: { editLoading?: boolean }) => {
    const navigate = useNavigate();
    return (
      <button
        disabled={editLoading}
        onClick={() => {
          music.set('menu');
          navigate('/g/game?mode=edit', {
            state: {
              editOrigin: {
                pathname: '/all',
                search: '?spotlight=game',
                transition: rememberEditTransition({ userId: 'owner', sessionId: null, games: [], jobs: [] }),
              },
            },
          });
        }}
      >
        {editLoading ? 'Loading…' : 'Edit'}
      </button>
    );
  },
}));
import { GameScreen } from './lazy-game-screen';
import { route } from './route';
import { GamesScreen } from '../games/GamesScreen';

beforeAll(() => GameScreen.load());

it('holds the list until the editor is ready without mounting title or requesting title music', () => {
  render(
    <MemoryRouter initialEntries={['/all?spotlight=game']}>
      <Routes>
        <Route path="/all" element={<GamesScreen />} />
        <Route path="/g/:gameId" element={route.element} />
        <Route path="/" element={<div>Title screen</div>} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('button', { name: 'Loading…' })).toBeDisabled();
  expect(document.querySelector('.games-backdrop')).toHaveAttribute('data-paused', 'true');
  expect(screen.queryByText('Title screen')).toBeNull();
  expect(music.set).not.toHaveBeenCalledWith('title');
  expect(screen.getByText('Editor frame').parentElement).toHaveStyle({ opacity: '0' });
  act(() => finish?.());
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(document.querySelector('.games-backdrop')).toBeNull();
});

it('keeps the editor mounted when opening and leaving a nested page', async () => {
  lifecycle.mounts = 0;
  lifecycle.unmounts = 0;
  const router = createMemoryRouter(
    [{ path: '/g/:gameId', element: route.element, children: [{ path: 'versions', element: <div>Versions</div> }] }],
    { initialEntries: ['/g/game'] },
  );
  render(<RouterProvider router={router} />);
  expect(lifecycle.mounts).toBe(1);
  await act(async () => {
    await router.navigate('/g/game/versions');
  });
  await act(async () => {
    await router.navigate('/g/game');
  });
  expect(lifecycle.mounts).toBe(1);
  expect(lifecycle.unmounts).toBe(0);
});

it('retains the snapshot through StrictMode setup and clears it when the route changes', async () => {
  const router = createMemoryRouter(
    [
      { path: '/all', element: <GamesScreen /> },
      { path: '/g/:gameId', element: route.element, children: [{ path: 'versions', element: <div>Versions</div> }] },
    ],
    { initialEntries: ['/all?spotlight=game'] },
  );
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const transition = (router.state.location.state as { editOrigin: { transition: string } }).editOrigin.transition;
  await act(async () => {
    await Promise.resolve();
  });
  expect(readEditTransition(transition, 'owner', null)).toBeDefined();
  await act(async () => {
    await router.navigate('/g/game/versions');
  });
  expect(readEditTransition(transition, 'owner', null)).toBeUndefined();
});

it('does not display another session’s saved list', () => {
  const transition = rememberEditTransition({ userId: 'other', sessionId: null, games: [], jobs: [] });
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/g/game',
          search: '?mode=edit',
          state: {
            editOrigin: {
              pathname: '/all',
              search: '?spotlight=secret',
              transition,
            },
          },
        },
      ]}
    >
      <Routes>
        <Route path="/g/:gameId" element={route.element} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(screen.getByText('Editor frame').parentElement).not.toHaveStyle({ opacity: '0' });
});
