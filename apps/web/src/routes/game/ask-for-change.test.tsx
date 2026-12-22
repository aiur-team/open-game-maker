import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useDock } from '../../features/build-chat/dock';
import { useAskForChange } from './ask-for-change';

const base = {
  peer: false,
  canEdit: true,
  mode: 'play' as const,
  gameId: 'g_1',
  branchId: 'main',
  title: 'Blobs',
};

beforeEach(() => useDock.getState().reset());
afterEach(() => vi.unstubAllEnvs());

it('opens the private chat for everybody who may edit, without leaving play', () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, requestMode }));
  expect(result.current.disabled).toBe(false);
  result.current.ask();
  // Switching to edit mode would checkpoint the run; a question about the game must not interrupt play.
  expect(requestMode).not.toHaveBeenCalled();
  expect(useDock.getState()).toMatchObject({ view: 'chat', draft: { gameId: 'g_1', branchId: 'main' } });
});

it('is off for somebody who may only play', () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, canEdit: false, requestMode }));
  expect(result.current.disabled).toBe(true);
  result.current.ask();
  expect(requestMode).not.toHaveBeenCalled();
  expect(useDock.getState().view).toBe('collapsed');
});

it('keeps the job-based entry for editors when the private conversation is off', async () => {
  const requestMode = vi.fn(() => Promise.resolve(true));
  const { result } = renderHook(() => useAskForChange({ ...base, requestMode }));
  expect(result.current.disabled).toBe(false);
  result.current.ask();
  expect(requestMode).toHaveBeenCalledWith('edit');
  await vi.waitFor(() => expect(useDock.getState().view).toBe('chat'));
});
