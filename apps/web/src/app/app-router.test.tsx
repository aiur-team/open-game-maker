import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, type RouteObject } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../routes/title/TitleScreen', () => ({ TitleScreen: () => <h1>Title</h1> }));
vi.mock('../routes/signin/SignInScreen', () => ({ SignInScreen: () => <h1>Sign in</h1> }));
const session = vi.hoisted(() => ({ isPending: false }));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: null, isPending: session.isPending }) }));

const rest: RouteObject[] = [
  { path: '/', element: <h1>Second title</h1> },
  { path: '/all', element: <h1>Games</h1> },
  { path: '/g/:gameId', element: <h1>Game</h1> },
];

// Each test is a new page: the start gates read the address once.
async function open(path: string) {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  const [{ createAppRouter }, gates] = await Promise.all([import('./app-router'), import('../lib/title-start')]);
  let release!: (routes: RouteObject[]) => void;
  let refuse!: (error: Error) => void;
  const load = vi.fn(
    () =>
      new Promise<RouteObject[]>((resolve, reject) => {
        release = resolve;
        refuse = reject;
      }),
  );
  const leave = vi.fn();
  let loaded = false;
  void gates.appLoaded.then(() => (loaded = true));
  return {
    opening: createAppRouter(load, leave),
    gates,
    load,
    leave,
    release: () => act(async () => release(rest)),
    refuse: () => act(async () => refuse(new Error('gone'))),
    loaded: () => loaded,
  };
}

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => {
  cleanup();
  session.isPending = false;
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('createAppRouter', () => {
  it('shows the title and sign-in without the other screens, then loads those once the title is shown', async () => {
    const app = await open('/');
    const router = await app.opening;
    render(<RouterProvider router={router} />);
    expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();
    expect(app.load).not.toHaveBeenCalled();

    await act(() => router.navigate('/signin?next=%2Fall'));
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(app.load).not.toHaveBeenCalled();

    app.gates.markTitleShown();
    await waitFor(() => expect(app.load).toHaveBeenCalledOnce());
    expect(app.loaded()).toBe(false);
    await app.release();
    expect(app.loaded()).toBe(true);

    await act(() => router.navigate('/g/g_1'));
    expect(screen.getByRole('heading', { name: 'Game' })).toBeVisible();
    await act(() => router.navigate('/'));
    expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();
    expect(app.load).toHaveBeenCalledOnce();
  });

  // React replaces the page's first-paint poster; without its own the screen went blank until the session answered.
  it('keeps the poster on the title while the session is being read', async () => {
    session.isPending = true;
    const app = await open('/');
    const { container } = render(<RouterProvider router={await app.opening} />);
    expect(container.querySelector('.title-town .t-poster img')).not.toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('opens a screen tapped before its bundle arrived as soon as it is there', async () => {
    const app = await open('/');
    const router = await app.opening;
    render(<RouterProvider router={router} />);
    let done: Promise<void>;
    act(() => void (done = router.navigate('/all')));
    await waitFor(() => expect(app.load).toHaveBeenCalledOnce());
    expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();

    await app.release();
    await act(() => done);
    expect(screen.getByRole('heading', { name: 'Games' })).toBeVisible();
    expect(app.leave).not.toHaveBeenCalled();
  });

  it('opens the screen as a new page when its bundle does not load', async () => {
    const app = await open('/');
    const router = await app.opening;
    render(<RouterProvider router={router} />);
    void router.navigate('/g/g_1?mode=edit#map');
    await waitFor(() => expect(app.load).toHaveBeenCalledOnce());
    await app.refuse();
    await waitFor(() => expect(app.leave).toHaveBeenCalledWith('/g/g_1?mode=edit#map'));
    expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();
  });

  it('lets the music and the town start when the other screens do not load', async () => {
    const app = await open('/');
    await app.opening;
    app.gates.markTitleShown();
    await waitFor(() => expect(app.load).toHaveBeenCalledOnce());
    await app.refuse();
    expect(app.loaded()).toBe(true);
  });

  it('says that something went wrong when a visit opens on another screen and its bundle does not load', async () => {
    const app = await open('/all');
    await app.refuse();
    render(<RouterProvider router={await app.opening} />);
    expect(screen.getByText('Something went wrong.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('loads every screen first when the visit opens on another one', async () => {
    const app = await open('/all');
    expect(app.load).toHaveBeenCalledOnce();
    await app.release();
    render(<RouterProvider router={await app.opening} />);
    expect(screen.getByRole('heading', { name: 'Games' })).toBeVisible();
    expect(app.loaded()).toBe(true);
  });
});

it('keeps the address of the page the player went to when the screen before it changes its own search late', async () => {
  const app = await open('/all?test');
  await app.release();
  const router = await app.opening;
  const list = router.state.matches.at(-1)!.route.id;
  await router.navigate('?spotlight=g_1', { fromRouteId: list });
  expect(window.location.search).toBe('?spotlight=g_1');

  await router.navigate('/g/g_1?mode=edit');
  await router.navigate('?spotlight=g_2', { fromRouteId: list, replace: true });
  expect(window.location.pathname + window.location.search).toBe('/g/g_1?mode=edit');
  // It can still send him somewhere.
  await router.navigate('/all', { fromRouteId: list });
  expect(window.location.pathname).toBe('/all');
});
