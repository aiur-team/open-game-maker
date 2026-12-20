import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import type { GameSummary } from './types';
import { useResumeCreation } from './useResumeCreation';

const failed: GameSummary = {
  id: 'g_1',
  ownerId: 'u_1',
  repo: null,
  title: 'Sky Hop',
  createdAt: '',
  creationStatus: 'failed',
};

afterEach(() => vi.unstubAllGlobals());

it('lets only the owner resume a failed game, shows it creating, then refetches the list', async () => {
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
  const { result } = renderHook(() => useResumeCreation('u_1'));

  expect(result.current.canResume(failed)).toBe(true);
  expect(result.current.canResume({ ...failed, ownerId: 'u_2' })).toBe(false);
  expect(result.current.canResume({ ...failed, creationStatus: 'ready' })).toBe(false);

  act(() => result.current.resume('g_1'));
  act(() => result.current.resume('g_1'));
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/games/g_1/resume');
  expect(result.current.shown(failed).creationStatus).toBe('creating');

  await act(async () => finish(new Response(JSON.stringify({ error: 'repo_provisioning_failed' }), { status: 502 })));
  await waitFor(() => expect(result.current.shown(failed).creationStatus).toBe('failed'));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['games'] });
});
