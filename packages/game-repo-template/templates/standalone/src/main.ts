import type { GameManifest, GameModule, SaveData } from '@ogm/contracts';
import { boot } from '@gm/sdk/core';
import { createShimHostV1 } from '@gm/sdk/shim-core';
import { z } from 'zod';

import { createEngine } from '../generated/upstream/engine.js';
import manifest from '../gm.manifest.json' with { type: 'json' };
import { adapter, SAVE_SCHEMA, saveBytes, type AdapterRuntime } from './adapter.js';

const engine = createEngine();
let shim: AdapterRuntime | undefined;
let paused = false;

const module: GameModule<unknown, number[]> = {
  manifest: manifest as unknown as GameManifest,
  designSchema: z.looseObject({}).prefault({}),
  controls: [],
  async mount(host) {
    return {
      pause() {
        paused = true;
        shim?.setPaused(true);
      },
      resume() {
        paused = false;
        shim?.setPaused(false);
        host.events.emit('checkpoint', {});
      },
      dispose: () => shim?.dispose(),
      applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: SAVE_SCHEMA, data: engine.read() }),
      restore: (save: SaveData<number[]>) => engine.write(saveBytes(save)),
      net: {
        spawn() {},
        despawn() {},
        snapshot: () => ({ tick: 0, state: null }),
        applySnapshot() {},
        hud: () => ({}),
      },
    };
  },
};

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const context = canvas.getContext('2d')!;
  const runtime = await boot(module, { build: import.meta.env.DEV ? 'draft' : 'published', headless: true });
  const host = createShimHostV1<number[]>(runtime, {
    loadReport: () => ({
      ms: performance.now(),
      fetchedBytes: 0,
      cachedBytes: 0,
      fetchedFiles: 0,
      cachedFiles: 0,
      persisted: null,
    }),
  });
  shim = adapter.boot(
    {
      title: manifest.title,
      engine,
      onStep: (callback) => runtime.onStep(callback),
      draw: (current) => current.draw(context),
      requestPause: () => runtime.host.requestPause?.(),
    },
    host,
  );
  shim.setPaused(paused);
  runtime.attachInput({
    canvas,
    mapping: {
      keyboard: { ArrowLeft: 'move.left', ArrowRight: 'move.right', Space: 'a', Enter: 'start' },
      touch: 'tap',
      gamepad: {},
      pointerLock: false,
    },
  });
  let last: number | undefined;
  const tick = (now: number) => {
    runtime.clock.advance(last === undefined ? 0 : Math.min(50, Math.max(0, now - last)));
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

void main();
