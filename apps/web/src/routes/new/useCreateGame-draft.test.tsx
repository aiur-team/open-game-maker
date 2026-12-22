import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useCreateGame } from './useCreateGame';

afterEach(() => vi.unstubAllGlobals());

// #3515: the agreed answers are attached as the game row is written, so a creation that stops later can resume.
it('sends the draft with the create request', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'g_1' }, { status: 201 }));
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(() => useCreateGame());

  await act(async () => {
    await result.current({}, { title: 'Sky Hop', draftId: 'd_1', draftRevision: 2 });
  });

  expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toMatchObject({
    title: 'Sky Hop',
    draftId: 'd_1',
    draftRevision: 2,
  });
});
