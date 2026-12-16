import type { ExternalGameAdapter } from '../external/boot.js';
import type { ExternalInputBinding } from '../external/input.js';
import { emscriptenConfigV1Schema, emscriptenPauseAction, type EmscriptenConfigV1 } from './config.js';
import { bootEmscripten } from './runtime.js';

function ignoreReportedFailure(action: () => void) {
  try {
    action();
  } catch {
    // The runtime has already reported the terminal fault.
  }
}

/** Builds the family lifecycle for the SDK's existing external game and save transport. */
export function createEmscriptenExternalAdapter(raw: EmscriptenConfigV1, boot = bootEmscripten): ExternalGameAdapter {
  const config = emscriptenConfigV1Schema.parse(raw);
  let runtime: ReturnType<typeof boot> | undefined;
  let checkpointReached = false;
  const bindings: Record<string, ExternalInputBinding> = { [emscriptenPauseAction]: () => undefined };
  for (const action of Object.keys(config.input)) {
    bindings[action] = (value, playerIndex) =>
      ignoreReportedFailure(() => runtime?.dispatchInput({ playerIndex, actions: { [action]: value } }));
  }
  return {
    input: {
      bindings,
      pauseAction: emscriptenPauseAction,
      // The linked SDL drivers use the host bridge for keyboard and physical gamepad input.
      disableNativeReaders: () => () => undefined,
      release: () =>
        ignoreReportedFailure(() => runtime?.dispatchInput({ playerIndex: 0, actions: {}, cancelPending: true })),
    },
    ...(config.save ? { storage: { config: config.save, canCapture: () => checkpointReached } } : {}),
    async start(context) {
      let startupSettled = false;
      try {
        const canvas = document.getElementById(config.canvasId);
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error(`Missing Emscripten canvas: ${config.canvasId}`);
        context.attachCanvas(canvas);
        runtime = boot(
          config,
          {
            capabilities: context.host.capabilities,
            viewport: {
              current: () => context.host.viewport.current(),
              onChange: (callback) =>
                context.host.viewport.onChange((view) => ignoreReportedFailure(() => callback(view))),
            },
            settings: {
              onChange: (callback) =>
                context.host.settings.onChange((settings) => ignoreReportedFailure(() => callback(settings))),
            },
            // ExternalGameAdapter delivers the host action frames through input.bindings.
            onInput: () => () => undefined,
            loadProgress: context.progress,
            ready: context.firstFrame,
            reportError(kind) {
              const startup = !startupSettled || kind === 'startup';
              queueMicrotask(() =>
                context.fail?.(
                  new Error(startup ? 'The game engine could not start.' : 'The game engine stopped unexpectedly.'),
                ),
              );
            },
          },
          {
            storage: context.storage,
            onRenderedFrame: context.renderedFrame,
            onSaveCheckpoint() {
              if (!context.storage) return;
              try {
                context.storage.checkpointMemfs();
              } catch (error) {
                if (context.saveFailed) {
                  queueMicrotask(() => context.saveFailed?.());
                  return;
                }
                if (!context.fail) throw error;
                queueMicrotask(() => context.fail?.(new Error('The game engine could not save.')));
                return;
              }
              checkpointReached = true;
              if (context.checkpoint) context.checkpoint();
              else context.host.events.emit('checkpoint', {});
            },
          },
        );
        runtime.setPaused(context.isPaused());
        await runtime.startup;
        startupSettled = true;
      } catch {
        throw new Error('The game engine could not start.');
      }
    },
    pause: () => ignoreReportedFailure(() => runtime?.setPaused(true)),
    resume: () => ignoreReportedFailure(() => runtime?.setPaused(false)),
    dispose() {
      const closing = runtime;
      runtime = undefined;
      checkpointReached = false;
      closing?.dispose();
    },
  };
}
