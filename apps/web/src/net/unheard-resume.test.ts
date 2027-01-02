import type { NetServerMessage } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { unheardResume } from './unheard-resume';

const stand = { epoch: 'epoch-1', tick: 120, startAt: 5_000 };
const tick = (serverTime: number): NetServerMessage => ({ t: 'net.tick', epoch: 'epoch-1', serverTime, tick: 120 });
const tellGame = vi.fn();

beforeEach(() => void vi.useFakeTimers({ now: 10_000 }));
afterEach(() => {
  vi.useRealTimers();
  tellGame.mockClear();
});

function countdown() {
  const unheard = unheardResume(tellGame, () => Date.now());
  unheard.heard({ t: 'net.resume', ...stand, at: 13_000 });
  return unheard;
}

it('lets the game go on by itself while the room is heard', () => {
  const unheard = countdown();
  for (let second = 1; second <= 4; second += 1) {
    vi.advanceTimersByTime(1_000);
    unheard.heard(tick(Date.now()));
  }
  expect(tellGame).not.toHaveBeenCalled();
});

it('holds the game when the room is silent, and lets it go on when the match did', () => {
  const unheard = countdown();
  vi.advanceTimersByTime(3_000);
  expect(tellGame.mock.calls).toEqual([['net.pause', stand]]);
  unheard.heard(tick(13_200));
  unheard.heard(tick(14_200));
  expect(tellGame.mock.calls.slice(1)).toEqual([['net.resume', stand]]);
});

it('leaves the game where it stands when the countdown was broken off', () => {
  const unheard = countdown();
  vi.advanceTimersByTime(3_000);
  unheard.heard({ t: 'net.pause', ...stand });
  unheard.heard(tick(13_200));
  expect(tellGame).toHaveBeenCalledTimes(1);
});
