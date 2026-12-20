import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useDock } from '../../features/build-chat/dock';
import { OWNER_ONLY_CHAT } from '../../features/build-chat/game-conversation-flag';
import { useAskForChange } from './ask-for-change';

const base = {
  peer: false,
  canEdit: true,
  ownsGame: true,
  mode: 'play' as const,
  gameId: 'g_1',
  branchId: 'main',
  title: 'Blobs',
};

beforeEach(() => useDock.getState().reset());
afterEach(() => vi.unstubAllEnvs());

it('opens the private chat for the owner without leaving play', () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, requestMode }));
  expect(result.current.disabled).toBe(false);
  result.current.ask();
  // Switching to edit mode would checkpoint the run; a question about the game must not interrupt play.
  expect(requestMode).not.toHaveBeenCalled();
  expect(useDock.getState()).toMatchObject({ view: 'chat', draft: { gameId: 'g_1', branchId: 'main' } });
});

it("refuses a collaborator who is not the game's owner", () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, ownsGame: false, requestMode }));
  expect(result.current).toMatchObject({ disabled: true, reason: OWNER_ONLY_CHAT });
  result.current.ask();
  expect(requestMode).not.toHaveBeenCalled();
  expect(useDock.getState().view).toBe('collapsed');
});

it('keeps the job-based entry for editors when the private conversation is off', async () => {
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, ownsGame: false, requestMode }));
  expect(result.current.disabled).toBe(false);
  result.current.ask();
  expect(requestMode).toHaveBeenCalledWith('edit');
  await vi.waitFor(() => expect(useDock.getState().view).toBe('chat'));
});
