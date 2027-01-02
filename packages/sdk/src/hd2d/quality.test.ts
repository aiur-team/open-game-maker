import { describe, expect, it } from 'vitest';

import { createFrameGovernor, createQualityController, pickQuality, type Hd2dQuality } from './quality.js';

describe('pickQuality', () => {
  it.each([
    // Without WebGL nothing can draw the effects, whatever the device.
    [{ dpr: 1, isMobile: false, webgl: false }, 'off'],
    [{ dpr: 3, isMobile: true, webgl: false }, 'off'],
    // Phones start low: #1225 measured high at a fraction of the effects-off frame rate.
    [{ dpr: 3, isMobile: true, webgl: true }, 'low'],
    [{ dpr: 1, isMobile: true, webgl: true }, 'low'],
    // Desktops start high unless the screen is dense enough to multiply every effect buffer's cost.
    [{ dpr: 1, isMobile: false, webgl: true }, 'high'],
    [{ dpr: 2, isMobile: false, webgl: true }, 'high'],
    [{ dpr: 3, isMobile: false, webgl: true }, 'low'],
  ] as const)('%o starts at %s', (device, quality) => {
    expect(pickQuality(device)).toBe(quality);
  });
});

describe('createFrameGovernor', () => {
  const budget = { frameMs: 33, slowFrames: 5 };

  it('drops to a visible minimal tier after sustained slow frames without turning effects off', () => {
    const governor = createFrameGovernor(budget);
    const tiers = [];
    let quality: Hd2dQuality = 'high';
    for (let frame = 0; frame < 15; frame += 1) tiers.push((quality = governor.sample(50, quality)));
    expect(tiers).toEqual([...Array(4).fill('high'), ...Array(5).fill('low'), ...Array(6).fill('minimal')]);
  });

  it('keeps the tier while frames are within budget, and lets fast frames forgive slow ones', () => {
    const governor = createFrameGovernor(budget);
    let quality: Hd2dQuality = 'high';
    for (let frame = 0; frame < 100; frame += 1) quality = governor.sample(frame % 2 ? 50 : 16, quality);
    expect(quality).toBe('high');
  });

  it('counts a game stuck at a few frames per second as slow', () => {
    const governor = createFrameGovernor(budget);
    let quality: Hd2dQuality = 'high';
    for (let frame = 0; frame < 5; frame += 1) quality = governor.sample(400, quality);
    expect(quality).toBe('low');
  });

  it('treats a long gap as a pause, not a slow frame', () => {
    const governor = createFrameGovernor(budget);
    let quality: Hd2dQuality = 'high';
    for (let frame = 0; frame < 20; frame += 1) quality = governor.sample(2000, quality);
    expect(quality).toBe('high');
  });

  it('starts counting again after a reset', () => {
    const governor = createFrameGovernor(budget);
    for (let frame = 0; frame < 4; frame += 1) governor.sample(50, 'high');
    governor.reset();
    expect(governor.sample(50, 'high')).toBe('high');
  });
});

describe('createQualityController', () => {
  const budget = { frameMs: 33, slowFrames: 3 };
  const target = () => {
    const seen: Hd2dQuality[] = [];
    return { seen, setQuality: (quality: Hd2dQuality) => seen.push(quality) };
  };

  it('puts every target on its tier and steps them down together', () => {
    const controller = createQualityController({ quality: 'high', budget });
    const [hd2d, vfx] = [target(), target()];
    controller.add(hd2d);
    controller.add(vfx);
    for (let i = 0; i < 3; i += 1) controller.sample(50);
    expect(controller.quality).toBe('low');
    expect(hd2d.seen).toEqual(['high', 'low']);
    expect(vfx.seen).toEqual(['high', 'low']);
  });

  it('stops driving a removed target, and a pinned tier restarts the count', () => {
    const controller = createQualityController({ budget });
    const vfx = target();
    const remove = controller.add(vfx);
    controller.sample(50);
    controller.sample(50);
    controller.setQuality('high');
    controller.sample(50);
    expect(controller.quality).toBe('high');
    remove();
    controller.setQuality('off');
    expect(vfx.seen).toEqual(['high']);
  });
});

it('keeps its tier at a steady 30 frames a second, which the browser rounds to a little over 33.3 ms', () => {
  const governor = createFrameGovernor();
  for (let frame = 0; frame < 200; frame += 1) expect(governor.sample(33.4, 'high')).toBe('high');
});
