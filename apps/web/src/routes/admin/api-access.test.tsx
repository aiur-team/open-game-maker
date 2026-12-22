import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { queryClient } from '../../app/query';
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

const creator = () => Response.json({ user: { id: 'u1' }, capability: 'creator', platformRole: 'none' });
const refused = () => Response.json({ error: 'forbidden' }, { status: 403 });
const lost = () => {
  throw new TypeError('Failed to fetch');
};
/** The account check on the app's own client. `ask` checks again, with this answer to every try. */
async function openAccount() {
  let answer: () => Response = creator;
  const asked = vi.fn(() => answer());
  vi.stubGlobal('fetch', async () => asked());
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ queries: { ...defaults.queries, retryDelay: 0 } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const { result } = renderHook(() => useAdminMe(), { wrapper });
  onTestFinished(() => {
    cleanup();
    queryClient.clear();
    queryClient.setDefaultOptions(defaults);
  });
  await waitFor(() => expect(result.current.attested).toBe(true));
  return {
    asked,
    ask: async (next: () => Response) => {
      answer = next;
      asked.mockClear();
      await act(() => queryClient.refetchQueries({ queryKey: ['admin', 'me'] }));
      // The screen hears of the answer a moment after the request ends.
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      const { attested, isError, data } = result.current;
      return { attested, isError, role: data?.capability };
    },
  };
}

it('keeps the role while a check gets no answer, and never after a refusal', async () => {
  const { ask } = await openAccount();
  const stands = { attested: true, isError: false, role: 'creator' };
  expect(await ask(lost)).toEqual(stands);
  expect(await ask(() => new Response('<h1>Bad gateway</h1>', { status: 502 }))).toEqual(stands);
  expect(await ask(refused)).toMatchObject({ attested: false, isError: true });
  expect(await ask(lost)).toMatchObject({ attested: false, isError: true });
  expect(await ask(creator)).toEqual(stands);
});

it('asks once when the account itself is refused, not again and again without a pause', async () => {
  const { ask, asked } = await openAccount();
  // An app that never stops asking would never let this test end.
  await ask(() => (asked.mock.calls.length > 50 ? lost() : refused()));
  expect(asked).toHaveBeenCalledOnce();
});
