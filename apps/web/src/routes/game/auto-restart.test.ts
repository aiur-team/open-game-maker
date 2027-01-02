import { act, renderHook } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { initialFrameState, useAutoRestart } from './auto-restart';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function play() {
  const { result, rerender } = renderHook(
    ({ gameId }) => {
      const [told, tell] = useState(initialFrameState);
      const [attempt, setAttempt] = useState(0);
      useLayoutEffect(() => tell(initialFrameState), [gameId, attempt]);
      return { ...useAutoRestart(told, gameId, attempt, setAttempt), tell, attempt, setAttempt };
    },
    { initialProps: { gameId: 'one' } },
  );
  const fail = (errorCode: string) => act(() => result.current.tell({ bridgeState: 'error', dropped: 0, errorCode }));
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  /** The start fails; how long until the next one. The screen sees a loading game until then, and the error if none. */
  const next = (errorCode: string) => {
    const { attempt } = result.current;
    fail(errorCode);
    const { frameState } = result.current;
    for (let waited = 0; waited <= 10_000; waited += 500) {
      pass(waited && 500);
      if (result.current.attempt === attempt) continue;
      expect(frameState.bridgeState).toBe('connecting');
      return waited;
    }
    expect(frameState.errorCode).toBe(errorCode);
    return undefined;
  };
  const tryAgain = () => act(() => result.current.setAttempt((attempt) => attempt + 1));
  return { result, fail, pass, next, tryAgain, open: (gameId: string) => rerender({ gameId }) };
}

const LOST = 'frame-bootstrap';
const WAITS = [1_000, 2_000, 3_000, 5_000, 8_000];

it('starts a game again when files were lost, each time later, and a silent one once, at once', () => {
  const { next, result } = play();
  expect([next(LOST), next('load-no-progress'), ...WAITS.slice(1).map(() => next(LOST))]).toEqual([
    1_000,
    0,
    ...WAITS.slice(1),
  ]);
  expect([next(LOST), next('ready-timeout'), next('boot_failed')]).toEqual([undefined, undefined, undefined]);
  expect(result.current.restarts).toBe(6);
});

it('has all its tries again after Try again, and for another game', () => {
  const { next, tryAgain, open } = play();
  const all = () => [...WAITS, 0].map(() => next(LOST));
  expect(all()).toEqual([...WAITS, undefined]);
  tryAgain();
  expect(all()).toEqual([...WAITS, undefined]);
  open('two');
  expect(all()).toEqual([...WAITS, undefined]);
});

it('waits while the device is offline', () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const { fail, pass, result } = play();
  fail(LOST);
  pass(60_000);
  expect(result.current).toMatchObject({ attempt: 0, frameState: { bridgeState: 'connecting' } });
  online.mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event('online')));
  pass(1_000);
  expect(result.current.attempt).toBe(1);
});
