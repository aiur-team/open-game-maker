import type { PlayerSettings } from '@ogm/contracts/game';
import { describe, expect, it, vi } from 'vitest';

import { createFeel, feelScale, HitStop, TraumaCamera } from './index.js';

describe('feel', () => {
  it('turns the player settings into scales', () => {
    expect(feelScale()).toEqual({ shake: 1, flash: 1, effects: 1, haptics: true });
    expect(feelScale({ reduceMotion: true, shakeStrength: 0.8, effectIntensity: 0.6 })).toEqual({
      shake: 0,
      flash: 1,
      effects: 0.3,
      haptics: false,
    });
    expect(feelScale({ reduceFlash: true, shakeStrength: 4, haptics: false })).toMatchObject({
      shake: 1,
      flash: 0,
      haptics: false,
    });
  });

  it('freezes ticks on the hit-stop bus, the longest request winning', () => {
    const stop = new HitStop();
    const heard: number[] = [];
    stop.on((frames) => heard.push(frames));
    stop.request(3);
    stop.request(2);
    expect(heard).toEqual([3, 2]);
    expect([stop.step(), stop.step(), stop.step(), stop.step()]).toEqual([true, true, true, false]);
  });

  it('shakes with trauma squared, decays, and repeats exactly', () => {
    const run = () => {
      const camera = new TraumaCamera({ maxOffset: 10, seed: 3 });
      camera.add(0.5);
      camera.step(0.1);
      return camera.offset();
    };
    expect(run()).toEqual(run());
    expect(Math.abs(run().x)).toBeLessThanOrEqual(10 * 0.35 * 0.35);
    const camera = new TraumaCamera();
    camera.add(1);
    camera.step(1);
    expect(camera.level).toBe(0);
    expect(camera.offset()).toEqual({ x: 0, y: 0, angle: 0 });
  });

  it('follows the host settings for shake and haptics', () => {
    let send: (settings: PlayerSettings) => void = () => {};
    const pulse = vi.fn();
    const feel = createFeel({ settings: { onChange: (cb) => ((send = cb), () => {}) }, haptics: { pulse } });
    feel.haptic('hit');
    expect(pulse).toHaveBeenCalledWith('medium');
    send({ mute: false, volume: 1, textScale: 1, reduceMotion: true });
    feel.camera.add(1);
    expect(feel.camera.offset()).toEqual({ x: 0, y: 0, angle: 0 });
    feel.haptic('impact');
    expect(pulse).toHaveBeenCalledTimes(1);
    feel.hitStop.request(4);
    expect(feel.probes()).toEqual({ hitStop: 4, trauma: 1 });
  });
});
