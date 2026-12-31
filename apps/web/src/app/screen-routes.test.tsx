import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { collectScreenRoutes } from './router';

const session = vi.hoisted(() => ({ pending: false, user: false, listeners: new Set<() => void>() }));
vi.mock('../lib/api/capability', () => ({
  useCapability: () => ({ data: undefined, isError: false, isPending: true, refetch: vi.fn() }),
}));
vi.mock('../lib/api/session', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    session.listeners.add(listener);
    return () => session.listeners.delete(listener);
  };
  return {
    useSession: () => {
      const isPending = useSyncExternalStore(subscribe, () => session.pending);
      return { data: session.user ? { user: { id: 'u1' } } : null, isPending };
    },
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  session.pending = false;
  session.user = false;
});

it('keeps the title up while a signed-out visitor’s session is checked again', () => {
  const routes = collectScreenRoutes({
    '../routes/title/route.tsx': {
      route: { path: '/', element: <h1>Title</h1>, loading: <p>Poster</p>, chrome: 'bare', auth: 'none' },
    },
  });
  render(<RouterProvider router={createMemoryRouter(routes)} />);
  expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();

  act(() => {
    session.pending = true;
    session.listeners.forEach((listener) => listener());
  });

  expect(screen.getByRole('heading', { name: 'Title' })).toBeVisible();
  expect(screen.queryByText('Poster')).toBeNull();
});

it.each(['who is signed in', 'what the account may do'])(
  'shows the title after a few seconds while the server is silent about %s (#3890)',
  (question) => {
    vi.useFakeTimers();
    session.pending = question === 'who is signed in';
    session.user = !session.pending;
    const routes = collectScreenRoutes({
      '../routes/title/route.tsx': {
        route: { path: '/', element: <h1>Title</h1>, loading: <p>Poster</p>, chrome: 'bare', auth: 'none' },
      },
    });
    render(<RouterProvider router={createMemoryRouter(routes)} />);
    expect(screen.getByText('Poster')).toBeVisible();

    act(() => void vi.advanceTimersByTime(5_000));
    const title = screen.getByRole('heading', { name: 'Title' });

    // The answer keeps the screen that is there.
    act(() => {
      session.pending = false;
      session.listeners.forEach((listener) => listener());
    });
    expect(screen.getByRole('heading', { name: 'Title' })).toBe(title);
  },
);
