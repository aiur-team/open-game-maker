import Phaser from 'phaser';

import type { Runtime } from '../../core/runtime.js';
import { createPhaserGame } from '../game.js';
import { bindLifecycle } from '../lifecycle.js';

declare global {
  interface Window {
    __loop: { bootedAtOnce: boolean; deltas: number[]; running(): boolean; frame(dt: number): void; dispose(): void };
  }
}

const deltas: number[] = [];
class Level extends Phaser.Scene {
  override update(_time: number, delta: number) {
    deltas.push(delta);
  }
}

/* The test is the clock: a frame is drawn only when it asks for one. */
const frames: ((dt: number) => void)[] = [];
const runtime = {
  timeRate: 1,
  clock: { dt: 1 / 60 },
  host: { viewport: { onChange: () => () => undefined } },
  onFrame: (listener: (dt: number) => void) => {
    frames.push(listener);
    return () => undefined;
  },
} as unknown as Runtime<unknown, unknown>;

const bootedAtOnce = document.readyState !== 'loading';
const { game } = await createPhaserGame(runtime, {
  parent: document.body,
  presentation: { orientation: 'any', minLogical: { w: 64, h: 64 }, fit: 'fixed' },
  scenes: [Level],
});
window.__loop = {
  bootedAtOnce,
  deltas,
  running: () => game.loop.running,
  frame: (dt) => frames.forEach((draw) => draw(dt)),
  dispose: () => bindLifecycle(runtime, game, 'level').dispose(),
};
