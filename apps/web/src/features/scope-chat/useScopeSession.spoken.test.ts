import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { ScopeChoices } from '@ogm/contracts';

import type { ScopeTransport } from './transport';
import { useScopeSession } from './useScopeSession';

const choices: ScopeChoices = {
  genre: 'Adventure',
  vibe: 'Cozy',
  family: 'x',
  world: 'Sky',
  players: 'single',
  pov: 'iso',
};

it('says that an answer was spoken, also when it waited for the draft or is said again', async () => {
  const postText = vi.fn<ScopeTransport['postText']>(async (job_id, text, _attachments, spoken) => ({
    ...{ id: `m_${text}`, job_id, at: '2026-11-02T07:00:00.000Z', actor: 'creator', kind: 'text', text },
    ...(spoken && { spoken }),
  }));
  let open!: (session: { sessionId: string; jobId: string }) => void;
  const transport: ScopeTransport = {
    createSession: vi
      .fn()
      .mockReturnValueOnce(new Promise((resolve) => (open = resolve)))
      .mockResolvedValue({ sessionId: 's_2', jobId: 'j_2' }),
    getSession: vi.fn().mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'open' }),
    abandonSession: vi.fn().mockResolvedValue(undefined),
    subscribe: () => () => undefined,
    postText,
  };
  const { result, unmount } = renderHook(() => useScopeSession('g_1', choices, transport));

  await act(async () => result.current.send('a bakery', undefined, true));
  expect(result.current.turns).toContainEqual(expect.objectContaining({ text: 'a bakery', spoken: true }));
  await act(async () => open({ sessionId: 's_1', jobId: 'j_1' }));
  await waitFor(() => expect(postText).toHaveBeenCalledWith('j_1', 'a bakery', undefined, true));

  await act(async () => result.current.send('on an island', undefined, true));
  expect(result.current.turns).toContainEqual({
    id: 'm_on an island',
    who: 'you',
    text: 'on an island',
    spoken: true,
  });

  postText.mockClear();
  await act(async () => result.current.tryAgain());
  await waitFor(() => expect(postText).toHaveBeenCalledWith('j_2', 'on an island', undefined, true));
  unmount();
});
