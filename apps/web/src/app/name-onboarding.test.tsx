import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { collectScreenRoutes } from './router';

vi.mock('../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'new-user' } }, isPending: false }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('resumes the original protected screen after saving the required name', async () => {
  let needsName = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') needsName = false;
      return new Response(
        JSON.stringify(
          needsName
            ? { name: 'user@example.test', nameSetupRequired: true, capability: 'creator' }
            : { name: 'Finn', nameSetupRequired: false, capability: 'creator' },
        ),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }),
  );
  const routes = collectScreenRoutes({
    '../routes/example/route.tsx': {
      route: { path: '/example', element: <h1>Destination</h1>, chrome: 'bare', auth: 'required' },
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/example'] })} />
    </QueryClientProvider>,
  );
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Finn' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('heading', { name: 'Destination' })).toBeVisible();
});
