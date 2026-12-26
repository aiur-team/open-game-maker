import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useWorkers } from './useWorkers';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api }));

describe('game workers', () => {
  it('keeps the game and raw ticket together for activity conversations across games', async () => {
    api.mockReset().mockImplementation(async (path: string) => ({
      workers: [{ ticket: '12', title: path, percent: 50, etaSeconds: null }],
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useWorkers([{ id: 'one' }, { id: 'two' }], undefined, 'owner'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.activity).toHaveLength(2));
    expect(result.current.activity.map(({ gameId, worker }) => [gameId, worker.ticket])).toEqual([
      ['one', '12'],
      ['two', '12'],
    ]);
    unmount();
    client.clear();
  });
  it('requests the full activity feed when explicitly selected', async () => {
    api.mockReset().mockResolvedValue({ workers: [{ ticket: '13', title: 'Queued', state: 'todo', percent: null }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useWorkers([{ id: 'one' }], undefined, 'owner', true), { wrapper });
    await waitFor(() => expect(result.current.activity).toHaveLength(1));
    expect(api).toHaveBeenCalledWith('/games/one/workers?activity=1', { signal: expect.any(AbortSignal) });
    expect(result.current.activity[0]?.worker.state).toBe('todo');
    unmount();
    client.clear();
  });
  it('reads only the active game and keeps ticket identifiers game-scoped', async () => {
    api.mockResolvedValue({ workers: [{ ticket: '12', title: 'Forest backdrop', percent: 50, etaSeconds: 10 }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useWorkers([{ id: 'one' }, { id: 'two' }], 'two', 'owner'), {
      wrapper,
    });
    await waitFor(() => expect(result.current.workers).toHaveLength(1));
    expect(api).toHaveBeenCalledWith('/games/two/workers', { signal: expect.any(AbortSignal) });
    expect(api).toHaveBeenCalledTimes(1);
    expect(result.current.workers[0]?.ticket).toBe('two:12');
    unmount();
    client.clear();
  });
  it('does not expose a previous creator’s cached workers after an account switch', async () => {
    api
      .mockReset()
      .mockResolvedValueOnce({ workers: [{ ticket: '12', title: 'Private build' }] })
      .mockRejectedValue(new Error('forbidden'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender, unmount } = renderHook(({ creator }) => useWorkers([{ id: 'one' }], undefined, creator), {
      wrapper,
      initialProps: { creator: 'owner' },
    });
    await waitFor(() => expect(result.current.workers).toHaveLength(1));
    rerender({ creator: 'other' });
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(result.current.workers).toEqual([]);
    expect(result.current.activity).toEqual([]);
    unmount();
    client.clear();
  });
});
