import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTaskOrder } from './useBuildOrder';

const order = (id: string, tickets: object[]) => ({
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: id,
  title: id,
  generated_at: '2026-12-01T00:00:00Z',
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
  progress: { status: 'unknown' },
  epics: [],
  features: [],
  lanes: [],
  gates: [],
  edges: [],
  waves: [{ index: 1, tickets: tickets.map((ticket) => (ticket as { id: string }).id) }],
  critical_path: { status: 'unknown' },
  tickets,
});
const planned = (id: string, number: number, kind: string) => ({ id, number, kind, title: id, status: 'queued' });

afterEach(() => vi.unstubAllGlobals());

function open(orders: Record<string, object | undefined>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const feature = /\/build-order\/([^/?]+)/u.exec(String(url))?.[1];
      if (!feature) return Response.json({ features: Object.keys(orders) });
      const found = orders[feature];
      return found ? Response.json(found) : Response.json({ error: 'build_order_unavailable' }, { status: 503 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useTaskOrder('g', '41', 'owner'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  }).result;
}

// The header ticket of a plan can share its number with the work it holds. Its neighbours are not the task's.
it('takes the work over the umbrella that shares its number', async () => {
  const result = open({ roads: order('roads', [planned('all-roads', 41, 'umbrella'), planned('road', 41, 'ticket')]) });
  await waitFor(() => expect(result.current.item?.id).toBe('road'));
});

it('finds a task in the game’s second build order when the first cannot be read', async () => {
  const result = open({ caves: undefined, roads: order('roads', [planned('road', 41, 'ticket')]) });
  await waitFor(() => expect(result.current.item?.id).toBe('road'));
  expect(result.current.order?.id ?? result.current.order?.build_order_id).toBe('roads');
});

it('has no plan for a task that no build order names', async () => {
  const result = open({ roads: order('roads', [planned('camp', 9, 'ticket')]) });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(result.current).toEqual({});
});
