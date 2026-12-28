import { afterEach, expect, it, vi } from 'vitest';

import { freshStill } from './stills.js';
import * as encoding from './report-frame-encoding.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function running() {
  const frames = new Set<() => void>();
  let look = 'before';
  const close = vi.fn();
  vi.spyOn(encoding, 'encodeReportFrame').mockImplementation(async (image) => ({
    image: (image as unknown as { look: string }).look,
    fallback: false,
  }));
  return {
    ...{ frames, close },
    draw: () => [...frames].forEach((frame) => frame()),
    change: (next: string) => void (look = next),
    game: {
      onFrame(callback: () => void) {
        frames.add(callback);
        return () => void frames.delete(callback);
      },
      snapshot: async () => ({ look, close }) as unknown as ImageBitmap,
    },
  };
}

it('is a picture of what the game draws after the question', async () => {
  const { game, draw, change, frames, close } = running();
  draw();
  const still = freshStill(game);
  change('after');
  draw();
  draw();
  await expect(still).resolves.toEqual({ image: 'after', fallback: false });
  expect(frames.size).toBe(0);
  expect(close).toHaveBeenCalledOnce();
});

it('is none while the game draws nothing', async () => {
  vi.useFakeTimers();
  const { game, frames } = running();
  const still = freshStill(game);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(still).resolves.toBeUndefined();
  expect(frames.size).toBe(0);
});
