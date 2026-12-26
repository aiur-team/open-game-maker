import type { GameManifest } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNetController } from './index.js';
import { createFixtureGame } from './test/fixture-game.js';

let visibility: DocumentVisibilityState = 'visible';
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A join the host never answers, so only the request's own time-out can end it. */
function unansweredJoin() {
  const controller = createNetController({
    manifest: { inputs: { actions: {} }, net: { authority: 'per-seat', maxSeats: 4 } } as GameManifest,
    hooks: createFixtureGame([0, 1]),
    localPlayerIndex: 0,
    send: vi.fn(),
    acceptInput: vi.fn(),
    syncPlayers: vi.fn(),
    setLocalPlayerIndex: vi.fn(),
    recordEvent: vi.fn(),
    now: () => 0,
  });
  const failed = vi.fn();
  controller.net.joinRoom('https://example.test/join/token').catch(failed);
  return failed;
}

it('does not time out a room request while the page is hidden', async () => {
  const failed = unansweredJoin();
  show('hidden');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(failed).not.toHaveBeenCalled();
});

it('still times out a visible room request', async () => {
  const failed = unansweredJoin();
  await vi.advanceTimersByTimeAsync(29_999);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(failed).toHaveBeenCalledWith(new Error('Room request timed out'));
});

it('counts only the visible time before and after the page was hidden', async () => {
  const failed = unansweredJoin();
  await vi.advanceTimersByTimeAsync(10_000);
  show('hidden');
  await vi.advanceTimersByTimeAsync(60_000);
  show('visible');
  await vi.advanceTimersByTimeAsync(19_999);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(failed).toHaveBeenCalledOnce();
});
