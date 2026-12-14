import { describe, expect, it } from 'vitest';
import { clipTime, PlaybackClock } from './playback-clock';

describe('shared preview playback', () => {
  it('keeps two clips on the same playhead across speed changes, seeking and pause', () => {
    const clock = new PlaybackClock();
    clock.frame(1000);
    expect(clock.frame(2000)).toBe(1);
    clock.setRate(0.5);
    const shared = clock.frame(3000);
    expect(clipTime(shared, 2, true)).toBe(1.5);
    expect(clipTime(shared, 1, true)).toBe(0.5);
    clock.setPlaying(false);
    clock.frame(6000);
    clock.setPlaying(true);
    clock.frame(7000);
    clock.setRate(2);
    expect(clock.frame(7500)).toBe(2.5);
    clock.seek(0.25);
    expect(clock.frame(9000)).toBe(0.25);
    expect(clipTime(2.5, 1, false)).toBe(1);
  });

  it('rejects invalid control values and safely handles missing clip durations', () => {
    const clock = new PlaybackClock();
    expect(() => clock.setRate(0)).toThrow(RangeError);
    expect(() => clock.seek(NaN)).toThrow(RangeError);
    expect(clipTime(1, 0, true)).toBe(0);
  });
});
