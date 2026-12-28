// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { installSdkRenderLoop } from './test-loop.js';
import type { Runtime } from '../core/runtime.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* A game's rules slow by themselves. Phaser's tweens ran on: a slowed blow would have landed before its figure swung. */
it('a tween of Phaser runs at the speed of the test', { timeout: 30_000 }, async () => {
  /* Phaser asks a canvas what it can do as it loads. */
  const context = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (own, name) => own[name] ?? (() => ({ data: new Uint8ClampedArray(4) })),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  const { default: Phaser } = await import('phaser');
  vi.useFakeTimers({ toFake: ['Date'] });

  const events = new Phaser.Events.EventEmitter();
  const tweens = new Phaser.Tweens.TweenManager({ sys: { events } } as never);
  events.emit('start');
  const game = {
    loop: { sleep: () => undefined, step: (time: number) => events.emit('update', time) },
    scene: { scenes: [{ tweens }] },
  };
  let draw!: (dt: number) => void;
  const runtime = { timeRate: 1, clock: { dt: 1 / 60 }, onFrame: (listener: typeof draw) => (draw = listener) };
  installSdkRenderLoop(runtime as unknown as Runtime<unknown, unknown>, game as never);
  const second = (rate: number) => {
    runtime.timeRate = rate;
    for (let i = 0; i < 50; i += 1) {
      vi.advanceTimersByTime(20);
      draw(rate / 60);
    }
  };
  const figure = { x: 0 };
  tweens.add({ targets: figure, x: 400, duration: 4_000 });
  second(1);
  const from = figure.x;
  expect(from).toBeGreaterThan(90);
  second(0.5);
  expect(figure.x - from).toBeCloseTo(50, -1);
  const stopped = figure.x;
  second(0);
  expect(figure.x).toBe(stopped);
  draw(0.1);
  expect(figure.x - stopped).toBeCloseTo(10);
  second(1);
  expect(figure.x - stopped).toBeCloseTo(110, -1);
});
