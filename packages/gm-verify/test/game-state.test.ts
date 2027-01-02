import type { Page } from 'playwright';
import { afterEach, expect, it, vi } from 'vitest';
import { GameState } from '../app-capture/game-state';
import { heardCount } from '../app-capture/input-hands';

vi.mock('../app-capture/input-hands', () => ({ heardCount: vi.fn(), MOVES: /^move/u }));
afterEach(() => void vi.useRealTimers());

/* An engine that has no state, but tells the app something at every press: each question took its whole timeout (#4896). */
it('stops asking a game that never answers, however often it speaks', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let heard = 0;
  vi.mocked(heardCount).mockImplementation(async () => (heard += 1));
  let asked = 0;
  const evaluate = async () => {
    asked += 1;
    vi.advanceTimersByTime(12_000);
  };
  const state = new GameState({ evaluate } as unknown as Page, 'touch');
  for (let look = 0; look < 40; look += 1) expect(await state.ask()).toBeUndefined();
  expect(asked).toBe(6);
});
