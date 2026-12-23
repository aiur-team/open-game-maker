import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { collectScreenRoutes, screenRouteObjects } from './router';
import type { ScreenRoute } from './screen';

const captureError = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  capability: undefined as 'creator' | 'player' | undefined,
}));
const menu = vi.hoisted(() => ({ broken: false }));

vi.mock('../features/bug-report', async (original) => ({
  ...(await original<typeof import('../features/bug-report')>()),
  captureError,
}));
vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: account.session, isPending: false }) }));
// As the real query: with nobody signed in it is switched off, and so stays pending.
vi.mock('../lib/api/capability', async (original) => ({
  ...(await original<typeof import('../lib/api/capability')>()),
  useCapability: () => ({
    data: account.capability && { capability: account.capability },
    isPending: account.capability === undefined,
  }),
}));
vi.mock('../lib/notify', () => ({ Toasts: () => null, useNotificationFeed: () => undefined }));
vi.mock('../features/build-chat/BuildChatDock', () => ({ BuildChatDock: () => null }));
vi.mock('./StudioMenu', () => ({
  StudioMenu: () => {
    if (menu.broken) throw new Error('broken menu');
    return <button type="button">Menu</button>;
  },
}));

beforeEach(() => {
  account.session = null;
  account.capability = undefined;
  menu.broken = false;
});

afterEach(() => {
  cleanup();
  captureError.mockReset();
  vi.restoreAllMocks();
});

const gamesLink = () => screen.getByRole('link', { name: 'Your games' });

function screenRoutes(route: Pick<ScreenRoute, 'path' | 'element' | 'chrome'>) {
  return collectScreenRoutes({
    '../routes/example/route.tsx': { route: { ...route, auth: 'none' } },
    '../routes/games/route.tsx': { route: { path: '/all', element: <h1>Library</h1>, chrome: 'bare', auth: 'none' } },
  });
}

describe('an address no screen claims', () => {
  // The last three sit under creator screens, which wait for the account.
  const unknown = ['/no/such/page', '/blobs/review/12/13', '/g/game-1/merge/plan-1/x', '/all/catalogue/nowhere'];

  it.each(unknown)('says so at %s to a visitor who is not signed in', (address) => {
    render(<App router={createMemoryRouter(screenRouteObjects, { initialEntries: [address] })} />);

    expect(screen.getByRole('status')).toHaveTextContent('This page doesn’t exist.');
    expect(gamesLink()).toHaveAttribute('href', '/all');
    expect(screen.getByRole('button', { name: 'Menu' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it.each(unknown)('says so at %s to a player, instead of sending them to Games', (address) => {
    account.session = { user: { id: 'u1' } };
    account.capability = 'player';
    const router = createMemoryRouter(screenRouteObjects, { initialEntries: [address] });
    render(<App router={router} />);

    expect(screen.getByRole('status')).toHaveTextContent('This page doesn’t exist.');
    expect(router.state.location.pathname).toBe(address);
  });

  it.each(['/blobs/review', '/blobs/review/12', '/g/game-1/merge', '/g/game-1/merge/plan-1'])(
    'still sends a player from the creator screen at %s to Games',
    async (address) => {
      account.session = { user: { id: 'u1' } };
      account.capability = 'player';
      const routes = screenRoutes({ path: '/*', element: <h1>Creators only</h1>, chrome: 'app' });
      render(<App router={createMemoryRouter(routes, { initialEntries: [address] })} />);

      expect(await screen.findByRole('heading', { name: 'Library' })).toBeVisible();
    },
  );

  // `/*` can't match a line break, so a link copied with one ends in the router's own 404, without the app chrome.
  it('says so at an address with a line break in it, and keeps no crash for a bug report', async () => {
    const router = createMemoryRouter(screenRouteObjects, { initialEntries: ['/no/such/page'] });
    render(<App router={router} />);
    await act(() => router.navigate('/settings/energy%0A'));

    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(captureError).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('This page doesn’t exist.');
    expect(gamesLink()).toHaveAttribute('href', '/all');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('a route that throws', () => {
  function Crash(): never {
    throw new Error('secret internals');
  }

  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));

  function expectCrashScreen() {
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(gamesLink()).toHaveAttribute('href', '/all');
    // React Router's own page prints the message and the stack, in production too.
    expect(document.body).not.toHaveTextContent(/secret internals|broken menu|Unexpected Application Error|\bat /);
    expect(document.querySelector('pre')).toBeNull();
  }

  it('shows the same screen for a bare screen, and keeps the crash for a bug report', async () => {
    const routes = screenRoutes({ path: '/play-alone/:gameId', element: <Crash />, chrome: 'bare' });
    render(<App router={createMemoryRouter(routes, { initialEntries: ['/play-alone/g_1'] })} />);

    expectCrashScreen();
    expect(captureError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      route: '/play-alone/g_1',
      gameId: 'g_1',
    });
    fireEvent.click(gamesLink());
    expect(await screen.findByRole('heading', { name: 'Library' })).toBeVisible();
  });

  it('shows the same screen inside the app chrome', () => {
    const routes = screenRoutes({ path: '/example', element: <Crash />, chrome: 'app' });
    render(<App router={createMemoryRouter(routes, { initialEntries: ['/example'] })} />);

    expectCrashScreen();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeVisible();
    expect(captureError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: '/example', gameId: undefined });
  });

  it('shows the same screen when the app chrome itself is what throws', () => {
    menu.broken = true;
    const routes = screenRoutes({ path: '/example', element: <h1>Example</h1>, chrome: 'app' });
    render(<App router={createMemoryRouter(routes, { initialEntries: ['/example'] })} />);

    expectCrashScreen();
    expect(captureError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: '/example', gameId: undefined });
  });
});
