import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useThreadAccess } from './thread';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// While aiur is switched off (#3427) the owner's thread answers `source: "off"`: the pinned chat bar must not offer a
// thread whose every message would be refused, or poll a daemon that is not there.
it.each([
  ['an available thread is offered', 'u_on', {}, true],
  ['an aiur-off thread is not', 'u_off', { source: 'off' }, false],
])('%s', async (_name, creatorId, body, offered) => {
  const fetcher = vi.fn(async () => Response.json(body));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useThreadAccess(creatorId, `s_${creatorId}`), { wrapper });
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  // Let the access check settle: an "off" answer must stay not offered, not flip to offered.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await waitFor(() => expect(result.current).toBe(offered));
});

it('asks once per page load, however long the menu was away', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  const open = () => renderHook(() => useThreadAccess('u_away', 's_away'), { wrapper });
  const menu = open();
  await vi.waitFor(() => expect(menu.result.current).toBe(true));
  menu.unmount();
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(open().result.current).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
});
