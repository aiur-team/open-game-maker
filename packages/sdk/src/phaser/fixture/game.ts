import Phaser from 'phaser';

import type { GameInstance } from '@ogm/contracts';

import { EventRing } from '../../core/events.js';
import type { SdkHostApi } from '../../core/host-api.js';
import { RuntimeImpl } from '../../core/runtime.js';
import { createPhaserGame } from '../game.js';
import { bindLifecycle } from '../lifecycle.js';

declare global {
  interface Window {
    __loop: {
      bootedAtOnce: boolean;
      deltas: number[];
      running(): boolean;
      frame(dt: number): void;
      play(fps: number): { timer: number; animation: number };
      dispose(): void;
    };
  }
}

const deltas: number[] = [];
class Level extends Phaser.Scene {
  constructor() {
    super('level');
  }

  override update(_time: number, delta: number) {
    deltas.push(delta);
  }
}

const host = {
  settings: { onChange: () => () => undefined },
  viewport: { current: () => undefined, onChange: () => () => undefined },
  dispatchInput: () => undefined,
} as unknown as SdkHostApi;
const instance = { dispose: () => undefined } as unknown as GameInstance<unknown, unknown>;
const runtime = new RuntimeImpl(instance, host, 'draft', 'play', new EventRing(), () => undefined);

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
  /* The test is the clock: a frame is drawn only when it asks for one. */
  frame: (dt) => runtime.render(dt),
  play(fps) {
    const scene = game.scene.getScene('level');
    const at = { timer: 0, animation: 0 };
    let now = 0;
    let next: FrameRequestCallback = () => undefined;
    window.requestAnimationFrame = (callback) => ((next = callback), 1);
    runtime.startLiveLoop();
    next(now);
    scene.time.delayedCall(1000, () => (at.timer = now));
    const key = 'walk';
    const frames = Array.from({ length: 10 }, () => ({ key: '__DEFAULT' }));
    scene.anims.create({ key, frames, frameRate: 10 });
    scene.add
      .sprite(8, 8, '__DEFAULT')
      .play(key)
      .once('animationcomplete', () => (at.animation = now));
    for (let frame = 1; frame <= 3 * fps; frame += 1) next((now = (frame * 1000) / fps));
    return at;
  },
  dispose: () => bindLifecycle(runtime, game, 'level').dispose(),
};
