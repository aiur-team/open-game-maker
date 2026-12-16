import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { CogTools } from './GameTools';

vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('./useActivity', () => ({ useActivity: () => ({ rows: [] }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openCog(imported: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      Response.json(input.endsWith('/external-source') ? { imported } : { users: [] }, {
        headers: { 'x-ogm-user-id': 'owner' },
      }),
    ),
  );
  function Location() {
    return <output>{useLocation().pathname}</output>;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CogTools game={{ id: 'g1', ownerId: 'owner', canManageAccess: true }} onEscape={() => {}} />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('offers source and updates for a recorded import, but not a native game', async () => {
  openCog(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Source & updates' }));
  expect(screen.getByText('/all/game/g1/source')).toBeVisible();
  cleanup();
  openCog(false);
  expect(await screen.findByRole('button', { name: 'Activity' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Source & updates' })).toBeNull();
});
