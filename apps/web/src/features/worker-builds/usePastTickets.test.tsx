import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { usePastTickets } from './usePastTickets';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api }));

it('hides cached ticket titles when the game becomes inaccessible', async () => {
  api.mockRejectedValue(new Error('forbidden'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['completed-tickets', 'owner', 'game'], {
    tickets: [{ ticket: '12', title: 'Private ticket', closedAt: '2026-11-01', outcome: 'Completed', url: '' }],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => usePastTickets([{ id: 'game' }], 'owner'), { wrapper });
  await waitFor(() => expect(result.current.error).toBe(true));
  expect(result.current.tickets).toEqual([]);
  unmount();
  client.clear();
});
