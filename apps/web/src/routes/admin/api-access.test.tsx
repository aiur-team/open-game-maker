import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '../../lib/api/client';
import { useAdminMe } from './api';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u1' }, session: { id: 's1' } } }),
}));

afterEach(() => vi.unstubAllGlobals());

it('hides a cached creator role and refreshes it when the next request observes demotion', async () => {
  let capability: 'creator' | 'player' = 'creator';
  let releaseRefresh: (() => void) | undefined;
  const refresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  const fetchMock = vi.fn(async (input: string) => {
    if (input.endsWith('/me')) {
      if (capability === 'player') await refresh;
      return Response.json({
        user: { id: 'u1', email: 'u@example.test' },
        capability,
        platformRole: 'none',
      });
    }
    return new Response('{}', {
      headers: {
        'content-type': 'application/json',
        'x-ogm-user-id': 'u1',
        'x-ogm-capability': capability,
        'x-ogm-platform-role': 'none',
      },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result, unmount } = renderHook(() => useAdminMe(), { wrapper });
  await waitFor(() => expect(result.current.data?.capability).toBe('creator'));
  capability = 'player';
  await act(async () => {
    await api('/games');
  });
  await waitFor(() => expect(result.current.data?.capability).not.toBe('creator'));
  await act(async () => {
    releaseRefresh?.();
  });
  await waitFor(() => expect(result.current.data?.capability).toBe('player'));
  expect(result.current.attested).toBe(true);
  unmount();
  client.clear();
});

it('does not accept an older creator response after a player response arrives', async () => {
  let releaseOld!: (value: Response) => void;
  const oldResponse = new Promise<Response>((resolve) => {
    releaseOld = resolve;
  });
  let meRequests = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/me')) {
        if (++meRequests === 1) return oldResponse;
        return Response.json({
          user: { id: 'u1', email: 'u@example.test' },
          capability: 'player',
          platformRole: 'none',
        });
      }
      return new Response('{}', {
        headers: {
          'content-type': 'application/json',
          'x-ogm-user-id': 'u1',
          'x-ogm-capability': 'player',
          'x-ogm-platform-role': 'none',
        },
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result, unmount } = renderHook(() => useAdminMe(), { wrapper });
  await waitFor(() => expect(meRequests).toBe(1));
  await act(async () => {
    await api('/games');
  });
  await waitFor(() => expect(result.current.data?.capability).toBe('player'));
  await act(async () => {
    releaseOld(
      Response.json({
        user: { id: 'u1', email: 'u@example.test' },
        capability: 'creator',
        platformRole: 'none',
      }),
    );
  });
  expect(result.current.data?.capability).toBe('player');
  unmount();
  client.clear();
});

it('asks for the account again at most once while several readers hear the same role', async () => {
  const account = { user: { id: 'u1', email: 'u@example.test' }, capability: 'creator', platformRole: 'none' };
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let meRequests = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input.endsWith('/me')) {
        meRequests += 1;
        await held;
        return Response.json(account);
      }
      return new Response('{}', {
        headers: {
          'content-type': 'application/json',
          'x-ogm-user-id': 'u1',
          'x-ogm-capability': 'creator',
          'x-ogm-platform-role': 'none',
        },
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result, unmount } = renderHook(() => [useAdminMe(), useAdminMe(), useAdminMe()], { wrapper });
  await waitFor(() => expect(meRequests).toBe(1));
  await act(async () => {
    await api('/games');
    await api('/jobs');
    await api('/games');
  });
  release();
  await waitFor(() => expect(result.current.every((query) => query.data?.capability === 'creator')).toBe(true));
  expect(meRequests).toBe(2);
  unmount();
  client.clear();
});
