import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useAdminBudget, useAdminMe, useAllowedUsers } from './api';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u' }, session: { id: 'new-session' } } }),
}));

it('does not attest a returning account from a previous session cache', async () => {
  let resolve!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['admin', 'me', 'u', 'old-session'], {
    user: { id: 'u', email: 'u@example.test' },
    capability: 'creator',
    platformRole: 'admin',
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useAdminMe(), { wrapper });
  expect(result.current.attested).toBe(false);
  await act(async () =>
    resolve(
      Response.json({
        user: { id: 'u', email: 'u@example.test' },
        capability: 'player',
        platformRole: 'none',
      }),
    ),
  );
  await waitFor(() => expect(result.current.attested).toBe(true));
  expect(result.current.data?.capability).toBe('player');
  unmount();
  client.clear();
  vi.unstubAllGlobals();
});

it('retries and reports an account request that never settles', async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useAdminMe(), { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(22_000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(result.current.isError).toBe(true);
  unmount();
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each<[string, () => { data: unknown }]>([
  ['budget', () => useAdminBudget()],
  ['allowed users', () => useAllowedUsers()],
])('recovers the %s when its first request spends the deadline', async (_name, useAdminQuery) => {
  vi.useFakeTimers();
  const fetchMock = vi
    .fn<() => Promise<Response>>()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockImplementation(async () => Response.json({ users: [] }));
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(useAdminQuery, { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12_000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(result.current.data).toEqual({ users: [] });
  unmount();
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([
  ['retries a timed-out budget request only once', () => new Promise<Response>(() => {}), 2],
  ['does not retry a refused one', async () => Response.json({ error: 'forbidden' }, { status: 403 }), 1],
] as const)('%s', async (_name, respond, requests) => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(respond);
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useAdminBudget(), { wrapper });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(22_000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(requests);
  expect(result.current.isError).toBe(true);
  unmount();
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
