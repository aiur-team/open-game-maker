import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import { useResumeCreation } from './useResumeCreation';

afterEach(() => vi.unstubAllGlobals());

it('resumes once while a resume runs, then refetches the list whatever the outcome', async () => {
  let finish!: (response: Response) => void;
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  const { result } = renderHook(() => useResumeCreation('g_1'));

  act(() => result.current.resume());
  act(() => result.current.resume());
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/games/g_1/resume');
  expect(result.current.resuming).toBe(true);

  await act(async () => finish(Response.json({ error: 'repo_provisioning_failed' }, { status: 502 })));
  await waitFor(() => expect(result.current.resuming).toBe(false));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games'] });
});
