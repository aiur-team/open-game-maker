import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useTaskScopeData } from './useTaskScopeData';
const api = vi.hoisted(() => vi.fn(async (path: string) => ({ rounds: [], previewChanges: [], path })));
vi.mock('../../lib/api/client', () => ({ api }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { session: { id: 's' } } }) }));
it('loads round history without requesting an owner-only ledger for other creators', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useTaskScopeData([], { gameId: 'g', ticket: '1' }, 'u', true, false), {
    wrapper,
  });
  await waitFor(() => expect(result.current.historyLoading).toBe(false));
  expect(result.current.historyError).toBe(false);
  expect(api).toHaveBeenCalledOnce();
  expect(api.mock.calls[0]?.[0]).toContain('/review-rounds?');
  unmount();
  client.clear();
});

it('hides cached ledger answers as soon as command access is revoked', () => {
  const client = new QueryClient();
  client.setQueryData(['game-commands', 'g', 'task-ledger', 'u', 's'], {
    reviews: [
      {
        id: 'secret',
        game_id: 'g',
        ticket: '1',
        job_id: null,
        title: 'Private',
        question: 'Private',
        decision_id: 'd',
        likes: [],
        dislikes: [],
        option_id: 'a',
        at: '',
      },
    ],
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ allowed }) => useTaskScopeData([], { gameId: 'g', ticket: '1' }, 'u', true, allowed),
    { wrapper, initialProps: { allowed: true } },
  );
  expect(result.current.history.map((item) => item.id)).toContain('answer:secret');
  rerender({ allowed: false });
  expect(result.current.history.map((item) => item.id)).not.toContain('answer:secret');
  unmount();
  client.clear();
});
