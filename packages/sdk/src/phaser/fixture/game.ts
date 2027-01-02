import Phaser from 'phaser';

import type { ActionFrame, GameInstance } from '@ogm/contracts';

import { EventRing } from '../../core/events.js';
import type { SdkHostApi } from '../../core/host-api.js';
import { RuntimeImpl } from '../../core/runtime.js';
import { cameraPresets } from '../camera-presets.js';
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
      follow(fps: number, ownShare?: number): number;
      paused(frames: number): number;
      dispose(): void;
    };
  }
}

const deltas: number[] = [];
class Level extends Phaser.Scene {
  follow: (dt: number) => void = () => undefined;

  constructor() {
    super('level');
  }

  override update(_time: number, delta: number) {
    deltas.push(delta);
    this.follow(delta / 1000);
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
  /** How far the camera got in half a second, to somebody who jumped 100 pixels away. */
  follow(fps, ownShare) {
    const scene = game.scene.getScene('level') as Level;
    scene.data.set('level.bounds', { x: 0, y: 0, width: 4000, height: 4000 });
    const camera = scene.cameras.main;
    const at: [number, number, number] = [2000, 2000, 0];
    const rig = cameraPresets.topdown(scene, camera);
    rig.attach({ position: () => at }, 0);
    if (ownShare) camera.setLerp(ownShare);
    runtime.render(0);
    const from = camera.scrollX;
    at[0] += 100;
    scene.follow = (dt) => rig.update(dt, {} as ActionFrame);
    for (let frame = 0; frame < fps / 2; frame += 1) runtime.render(1 / fps);
    return camera.scrollX - from;
  },
  /** Where the camera is after frames drawn while the editor holds the time. */
  paused(frames) {
    for (let frame = 0; frame < frames; frame += 1) runtime.render(0);
    return game.scene.getScene('level').cameras.main.scrollX;
  },
  dispose: () => bindLifecycle(runtime, game, 'level').dispose(),
};
