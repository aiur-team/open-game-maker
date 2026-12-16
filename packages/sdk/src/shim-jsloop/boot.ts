import type { ActionFrame, GameManifest } from '@ogm/contracts';

import type { BuildKind } from '../core/runtime.js';
import { bootExternalGame } from '../external/boot.js';
import { alternateKeyCode } from '../shim-core/web/keys.js';
import { configureJsLoopManifest, jsLoopConfigSchema, jsLoopStorageConfig, type JsLoopConfigV1 } from './config.js';
import { launchJsLoop, type JsLoopRuntime } from './runtime.js';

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

  let game: JsLoopRuntime | undefined;
  let receiveInput: ((frame: ActionFrame) => void) | undefined;
  let tick = 0;
  const active: ActionFrame['actions'] = {};
  const dispatch = (cancelPending = false) =>
    receiveInput?.({
      tick: ++tick,
      source: 'gamepad',
      playerIndex: 0,
      actions: { ...active },
      ...(cancelPending ? { cancelPending } : {}),
    });

  return bootExternalGame({
    manifest,
    canvas,
    build: options.build ?? 'draft',
    hostOrigin: options.hostOrigin,
    adapter: {
      ...(storage ? { storage: { config: storage } } : {}),
      input: {
        pauseAction: 'pause',
        keyboardAlias: alternateKeyCode,
        bindings: Object.fromEntries(
          Object.keys(manifest.inputs.actions).map((action) => [
            action,
            (value, index) => {
              if (index === 0 && validated.bindings.some((binding) => binding.action === action)) {
                active[action] = value;
                dispatch();
              }
            },
          ]),
        ),
        disableNativeReaders: () => () => undefined, // The checked stage rewrites the native readers before execution.
        release() {
          for (const action of Object.keys(active)) delete active[action];
          dispatch(true);
        },
      },
      async start(context) {
        const frameStorage = context.storage?.localStorage;
        game = launchJsLoop(
          validated,
          {
            capabilities: context.host.capabilities,
            viewport: context.host.viewport,
            settings: context.host.settings,
            loadProgress: context.progress,
            ready: context.firstFrame,
            onInput(callback) {
              receiveInput = callback;
              return () => {
                receiveInput = undefined;
              };
            },
          },
          {
            startPaused: context.isPaused(),
            workerSources: options.workerSources,
            renderedFrame: context.renderedFrame,
            // External boot already awaited the selected restore, and owns capture, persistence and disposal.
            ...(frameStorage ? { prepareStorage: async () => ({ storage: frameStorage, dispose() {} }) } : {}),
          },
        );
        await game.loaded;
      },
      pause: () => game?.setPaused(true),
      resume: () => game?.setPaused(false),
      dispose: () => game?.dispose(),
    },
  });
}
