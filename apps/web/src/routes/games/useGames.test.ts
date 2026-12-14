import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

import { fetchGames, useGames } from './useGames';
import { clearGamesDenial, denyGames, gamesDenied } from './gamesCache';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'race-user' } } }) }));

describe('fetchGames', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('times out and aborts a request that never completes', async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        requestSignal = init.signal ?? undefined;
        return new Promise<Response>(() => {});
      }),
    );
    const request = fetchGames(new AbortController().signal);
    const result = expect(request).rejects.toThrow('Request timed out');
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(requestSignal?.aborted).toBe(true);
  });
});

it('does not clear a denial when an earlier games request completes', async () => {
  clearGamesDenial('race-user', 'creator');
  let complete!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result, unmount } = renderHook(() => useGames('creator'), { wrapper });
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
  denyGames('race-user', 'creator');
  await act(async () => complete(Response.json({ games: [] })));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(gamesDenied('race-user', 'creator')).toBe(true);
  expect(localStorage.getItem('ogm.games.v2.race-user')).toBeNull();
  unmount();
  client.clear();
  clearGamesDenial('race-user', 'creator');
  vi.unstubAllGlobals();
}, 30_000);
