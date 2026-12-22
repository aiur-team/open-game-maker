import type { GameManifest } from '@ogm/contracts';
import { bootExternalGame } from '@gm/sdk/external';

import { createEngine } from '../generated/upstream/engine.js';
import manifest from '../gm.manifest.json' with { type: 'json' };
import { createExternalGame } from './adapter.js';

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const context = canvas.getContext('2d')!;
  const gameManifest = manifest as unknown as GameManifest;
  const steps = new Set<() => void>();
  const adapter = createExternalGame(gameManifest, createEngine(), {
    title: manifest.title,
    onStep(callback) {
      steps.add(callback);
      return () => steps.delete(callback);
    },
    draw: (engine) => engine.draw(context),
  });
  const runtime = await bootExternalGame({
    manifest: {
      ...gameManifest,
      controlBindings: {
        ArrowLeft: 'move.left',
        ArrowRight: 'move.right',
        Space: 'a',
        Enter: 'start',
        ...gameManifest.controlBindings,
      },
    },
    canvas,
    adapter,
    build: import.meta.env.MODE === 'test' ? 'test' : import.meta.env.DEV ? 'draft' : 'published',
  });
  runtime.onStep(() => {
    for (const step of steps) step();
  });
}

void main();
