import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { collectScreenRoutes } from './router';

const session = vi.hoisted(() => ({ pending: false, listeners: new Set<() => void>() }));
vi.mock('../lib/api/session', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    session.listeners.add(listener);
    return () => session.listeners.delete(listener);
  };
  return {
    useSession: () => ({ data: null, isPending: useSyncExternalStore(subscribe, () => session.pending) }),
  };
});

afterEach(cleanup);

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
