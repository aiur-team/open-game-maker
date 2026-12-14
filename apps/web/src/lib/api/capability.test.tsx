import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { useCreatorCapability } from './capability';

vi.mock('./session', () => ({ useSession: () => ({ data: { user: { id: 'player' } } }) }));

it('fails closed while loading and for a Player account', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ capability: 'player' }), {
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useCreatorCapability(), { wrapper });
  expect(result.current).toBe(false);
  await waitFor(() => expect(client.getQueryData(['account-capability', 'player'])).toEqual({ capability: 'player' }));
  expect(result.current).toBe(false);
  unmount();
  vi.unstubAllGlobals();
});

it('keeps a creator a creator while their capability refetches', async () => {
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      calls += 1;
      if (calls > 1) return new Promise<Response>(() => {});
      return new Response(JSON.stringify({ capability: 'creator' }), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useCreatorCapability(), { wrapper });
  await waitFor(() => expect(result.current).toBe(true));
  void client.invalidateQueries({ queryKey: ['account-capability', 'player'] });
  await waitFor(() => expect(calls).toBe(2));
  /* A background refetch must not unmount the editor or bounce the creator to /all. */
  expect(result.current).toBe(true);
  unmount();
  vi.unstubAllGlobals();
});
