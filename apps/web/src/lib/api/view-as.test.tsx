import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { requireAdmin } from '../../routes/admin/guard';
import { useAdminMe } from '../../routes/admin/api';
import { useCapability, useRealAccount } from './capability';
import { applyViewAs, clearViewAs, realRole, setViewAs } from './view-as';

vi.mock('./session', () => ({
  useSession: () => ({ data: { user: { id: 'kim' }, session: { id: 's1' } } }),
}));

const admin = {
  user: { id: 'kim', email: 'kim@example.test' },
  capability: 'creator' as const,
  platformRole: 'admin' as const,
  requireGameGrants: false,
  name: 'Kim',
  nameSetupRequired: false,
};

afterEach(() => {
  clearViewAs();
  vi.unstubAllGlobals();
});

it('maps /me to the three app roles', () => {
  expect(realRole({ capability: 'player', platformRole: 'none' })).toBe('player');
  expect(realRole({ capability: 'creator', platformRole: 'qa' })).toBe('creator');
  expect(realRole({ capability: 'creator', platformRole: 'maintainer' })).toBe('admin');
});

// The lens only hides: a Player who stored "admin" must never gain an admin gate.
it('lowers the role it is given and never raises it', () => {
  expect(applyViewAs(admin, 'player')).toMatchObject({ capability: 'player', platformRole: 'none' });
  expect(applyViewAs(admin, 'creator')).toMatchObject({ capability: 'creator', platformRole: 'none' });
  expect(applyViewAs({ ...admin, commandOwner: true }, 'creator').commandOwner).toBe(false);
  const player = { capability: 'player' as const, platformRole: 'none' as const };
  expect(applyViewAs(player, 'admin')).toBe(player);
  expect(applyViewAs(admin, null)).toBe(admin);
});

// Kevin's acceptance: an admin who picks Player sees no New game, Edit or Admin; switching back restores them,
// and the server role never changes. Every one of those gates reads these two hooks.
it('shows an admin the app as a Player without asking the server to change anything', async () => {
  const fetch = vi.fn(async () => Response.json(admin));
  vi.stubGlobal('fetch', fetch);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => ({ capability: useCapability(), me: useAdminMe(), real: useRealAccount() }), {
    wrapper,
  });
  await waitFor(() => expect(result.current.me.data?.platformRole).toBe('admin'));
  await waitFor(() => expect(result.current.capability.data?.capability).toBe('creator'));

  act(() => setViewAs('kim', 'player'));
  expect(result.current.capability.data?.capability).toBe('player');
  expect(result.current.me.data?.capability).toBe('player');
  expect(requireAdmin(result.current.me.data ?? null)).toBe('redirect');
  expect(result.current.real.data?.platformRole).toBe('admin');

  act(() => setViewAs('kim', null));
  expect(result.current.capability.data?.capability).toBe('creator');
  expect(requireAdmin(result.current.me.data ?? null)).toBe('ok');

  const calls = fetch.mock.calls as unknown as [RequestInfo, RequestInit | undefined][];
  expect(calls.every(([, init]) => (init?.method ?? 'GET').toUpperCase() === 'GET')).toBe(true);
});

it('ignores a choice another account left in this tab', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(admin)),
  );
  setViewAs('someone-else', 'player');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useAdminMe(), { wrapper });
  await waitFor(() => expect(result.current.data?.platformRole).toBe('admin'));
});
