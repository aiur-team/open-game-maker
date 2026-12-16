import type { GameManifest } from '@ogm/contracts';

import type { BuildKind } from '../core/runtime.js';
import { bootExternalGame } from '../external/boot.js';
import { createExternalShim } from '../shim-core/external.js';
import { alternateKeyCode } from '../shim-core/web/keys.js';
import { configureJsLoopManifest, jsLoopConfigSchema, jsLoopStorageConfig, type JsLoopConfigV1 } from './config.js';
import { launchJsLoop } from './runtime.js';

export interface JsLoopGameOptions {
  build?: BuildKind;
  hostOrigin?: string;
  workerSources?: Readonly<Record<string, string>>;
}

/** Reuse the external-game player's one bridge, initial save hold, async checkpoint and pause policy. */
export async function bootJsLoop(config: JsLoopConfigV1, inputManifest: GameManifest, options: JsLoopGameOptions = {}) {
  const validated = jsLoopConfigSchema.parse(config);
  const manifest = configureJsLoopManifest(inputManifest, validated);
  const storage = jsLoopStorageConfig(validated);
  const canvas = document.getElementById(validated.viewport.canvases[0]!);
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('JS-loop primary canvas is missing');

  return bootExternalGame({
    manifest,
    canvas,
    build: options.build ?? 'draft',
    hostOrigin: options.hostOrigin,
    adapter: createExternalShim({
      ...(storage ? { storage: { config: storage } } : {}),
      actions: Object.keys(manifest.inputs.actions),
      pauseAction: 'pause',
      keyboardAlias: alternateKeyCode,
      accept: (action) => validated.bindings.some((binding) => binding.action === action),
      start(context, host) {
        const frameStorage = context.storage?.localStorage;
        const game = launchJsLoop(validated, host, {
          startPaused: context.isPaused(),
          workerSources: options.workerSources,
          renderedFrame: context.renderedFrame,
          // External boot already awaited the selected restore, and owns capture, persistence and disposal.
          ...(frameStorage ? { prepareStorage: async () => ({ storage: frameStorage, dispose() {} }) } : {}),
        });
        return { runtime: game, loaded: game.loaded };
      },
    }),
  });
}
