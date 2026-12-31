import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useCreatorCommands, useCreatorReviewCommands, useGameCommands } from './commands';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 's_1' } } }),
}));

const calls: Array<{ url: string; method: string }> = [];

function ReviewCommandsProbe() {
  useCreatorReviewCommands('creator-1');
  return null;
}

function GameCommandsProbe() {
  useGameCommands('g_1');
  return null;
}

afterEach(() => {
  cleanup();
  calls.length = 0;
  vi.unstubAllGlobals();
});

it('treats a forbidden menu poll as an empty successful inbox', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"forbidden"}', { status: 403 })));
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCreatorCommands('player'), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current).toMatchObject({ commands: [], sessions: [], isError: false });
});

it('does not contact a refused inbox again until the session changes', async () => {
  const fetcher = vi.fn(async () => new Response('{"error":"forbidden"}', { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(({ sessionId }) => useCreatorCommands('player', sessionId), {
    wrapper,
    initialProps: { sessionId: 'refused-session' },
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  await result.current.refetch();
  expect(fetcher).toHaveBeenCalledTimes(1);
  rerender({ sessionId: 'fresh-session' });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
});

it('hides cached review commands when the creator loses authorization', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ commands: [{ decision_id: 'report:private' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    .mockResolvedValueOnce(new Response('{"error":"forbidden"}', { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCreatorReviewCommands('creator-private', false, 'private-session'), {
    wrapper,
  });
  await waitFor(() => expect(result.current.commands).toHaveLength(1));
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('x-ogm-expected-user-id')).toBe('creator-private');
  await client.invalidateQueries({ queryKey: ['creator-commands'] });
  await waitFor(() => expect(result.current.error).toBe(true));
  expect(result.current.commands).toEqual([]);
});

it('requests missing media for hidden incomplete Commands from the creator review feed', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (method === 'GET')
        return new Response(
          JSON.stringify({
            commands: [],
            missing_media_commands: [{ game_id: 'g_1', decision_id: 'd_missing' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <ReviewCommandsProbe />
    </QueryClientProvider>,
  );

  await waitFor(() =>
    expect(calls).toContainEqual({
      url: '/api/v1/games/g_1/commands/d_missing/missing-media',
      method: 'POST',
    }),
  );
});

it('requests missing media for hidden incomplete Commands from the game inbox', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (method === 'GET')
        return new Response(
          JSON.stringify({
            commands: [],
            missing_media_commands: [{ game_id: 'g_1', decision_id: 'd_missing' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <GameCommandsProbe />
    </QueryClientProvider>,
  );

  await waitFor(() =>
    expect(calls).toContainEqual({
      url: '/api/v1/games/g_1/commands/d_missing/missing-media',
      method: 'POST',
    }),
  );
});

it('retries a transient missing-media request once', async () => {
  let posts = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET')
        return new Response(
          JSON.stringify({ missing_media_commands: [{ game_id: 'g_1', decision_id: 'd_retry' }], commands: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      calls.push({ url: String(input), method });
      posts += 1;
      return new Response('{}', { status: posts === 1 ? 503 : 200 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <GameCommandsProbe />
    </QueryClientProvider>,
  );

  await waitFor(() => expect(posts).toBe(2), { timeout: 4000 });
});

it.each(['0', '1'])('keeps the question sessions beside the decisions with the switch at %s', async (on) => {
  vi.stubEnv('VITE_AIUR_OPEN_DECISIONS', on);
  const question_sessions = [{ game_id: 'g_1', game_title: 'Garden', count: 5 }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ commands: [], question_sessions })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCreatorCommands('player', `sessions ${on}`), { wrapper });
  await waitFor(() => expect(result.current.sessions).toEqual(question_sessions));
  expect(result.current.commands).toEqual([]);
  vi.unstubAllEnvs();
});
