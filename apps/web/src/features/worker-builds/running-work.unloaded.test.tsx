import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { GARDEN, WORK_CASES } from './running-work.testing';
import { useWorkers } from './useWorkers';

/* The package's file can't be loaded, as after a deploy that took it away. */
const asked = vi.hoisted(() => ({ times: 0 }));
vi.mock('@aiur/build-activity-board/selection', () => {
  asked.times += 1;
  throw new Error('Failed to fetch dynamically imported module');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps today's rows when the package can't load", async () => {
  vi.stubEnv('VITE_AIUR_RUNNING_WORK', '1');
  const { workers } = WORK_CASES['a repeated row'][GARDEN];
  const rows = workers.map((row) => ({ ...row, generation: '1' }));
  vi.stubGlobal('fetch', async () =>
    Response.json({ workers: rows, access_generation: 'access-1', revision: 'work-1' }),
  );
  const client = new QueryClient();
  const { result } = renderHook(() => useWorkers([{ id: GARDEN }], undefined, 'owner'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(asked.times).toBe(1));
  await act(async () => void (await import('@aiur/build-activity-board/selection').catch(() => undefined)));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.activity.map(({ worker }) => worker)).toEqual(rows);
  expect(result.current).toMatchObject({ failed: [], error: false });
  client.clear();
});
