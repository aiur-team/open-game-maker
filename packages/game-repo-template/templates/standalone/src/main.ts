import type { GameManifest } from '@ogm/contracts';
import { boot } from '@gm/sdk/core';
import { createShimHostV1 } from '@gm/sdk/shim-core';

import { createEngine } from '../generated/upstream/engine.js';
import manifest from '../gm.manifest.json' with { type: 'json' };
import { createGame } from './adapter.js';

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const context = canvas.getContext('2d')!;
  const game = createGame(manifest as unknown as GameManifest, createEngine());
  const runtime = await boot(game.module, { build: import.meta.env.DEV ? 'draft' : 'published', headless: true });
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
  game.boot(
    {
      title: manifest.title,
      onStep: (callback) => runtime.onStep(callback),
      draw: (engine) => engine.draw(context),
      requestPause: () => runtime.host.requestPause?.(),
    },
    host,
  );
  runtime.attachInput({
    canvas,
    mapping: {
      keyboard: { ArrowLeft: 'move.left', ArrowRight: 'move.right', Space: 'a', Enter: 'start' },
      touch: 'tap',
      gamepad: {},
      pointerLock: false,
    },
  });
  // Keys are read from the canvas.
  canvas.addEventListener('pointerdown', () => canvas.focus());
  canvas.focus();
  let last: number | undefined;
  const tick = (now: number) => {
    runtime.clock.advance(last === undefined ? 0 : Math.min(50, Math.max(0, now - last)));
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

void main();
