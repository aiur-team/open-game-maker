import { expect, it, vi } from 'vitest';
import { playedTrailer, stopTrailers, trailerVideo } from './trailerVideo';

vi.mock('../../lib/sound/context', () => ({
  ctx: { createMediaElementSource: () => ({ connect: () => undefined }), addEventListener: () => undefined },
  musicBus: {},
  trailerBus: {},
  node: () => ({ disconnect: () => undefined }),
  ramp: () => undefined,
}));

// Picking a game without a trailer retires the old one before the screen redraws; its frame is still needed then.
it('still offers a played trailer while it fades out, and not after', () => {
  vi.useFakeTimers();
  const video = trailerVideo('/a.mp4');
  video.setAttribute('data-playing', '');
  vi.spyOn(video, 'pause').mockImplementation(() => undefined);

  stopTrailers();
  expect(playedTrailer('/a.mp4')).toBe(video);

  vi.runAllTimers();
  expect(playedTrailer('/a.mp4')).toBeUndefined();
  vi.useRealTimers();
});
