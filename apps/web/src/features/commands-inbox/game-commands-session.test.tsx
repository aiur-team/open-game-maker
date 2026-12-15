import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useGameCommands } from './commands';

const identity = vi.hoisted(() => ({ user: 'owner', session: 'session-a' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: identity.user }, session: { id: identity.session } } }),
}));
afterEach(() => {
  identity.user = 'owner';
  identity.session = 'session-a';
  vi.unstubAllGlobals();
});
const page = { commands: [{ decision_id: 'report:r1', report: { reporter: { name: 'Maya' } } }] };
function wrap(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

it('does not reuse an owner report for a different account or session', async () => {
  let release!: (response: Response) => void;
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(
      new Response('{"commands":[]}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetcher);
  const { result, rerender } = renderHook(() => useGameCommands('g1'), {
    wrapper: wrap(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
  });
  await waitFor(() => expect(result.current.commands).toHaveLength(1));
  identity.user = 'other';
  identity.session = 'session-b';
  rerender();
  expect(result.current.commands).toEqual([]);
  release(new Response('{"error":"forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } }));
  await waitFor(() => expect(result.current.accessDenied).toBe(true));
  expect(result.current.commands).toEqual([]);
  identity.user = 'owner';
  identity.session = 'session-c';
  rerender();
  expect(result.current.commands).toEqual([]);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
});

it('hides a previously loaded report when permission is revoked in the same session', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    .mockResolvedValueOnce(
      new Response('{"error":"forbidden"}', { status: 403, headers: { 'content-type': 'application/json' } }),
    );
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(() => useGameCommands('g1'), {
    wrapper: wrap(new QueryClient({ defaultOptions: { queries: { retry: false } } })),
  });
  await waitFor(() => expect(result.current.commands).toHaveLength(1));
  await result.current.refetch();
  await waitFor(() => expect(result.current.accessDenied).toBe(true));
  expect(result.current.commands).toEqual([]);
});
