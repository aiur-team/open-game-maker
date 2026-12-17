import type { ExternalGameAdapter, ExternalGameContext } from '../external/boot.js';
import type { ExternalInputBinding } from '../external/input.js';
import { shimErrorMessage } from '../shim-core/error.js';
import { alternateKeyCode } from '../shim-core/web/keys.js';
import { emscriptenRuntimeConfigV1Schema, emscriptenPauseAction, type EmscriptenRuntimeConfigV1 } from './config.js';
import { bootEmscripten } from './runtime.js';

function ignoreReportedFailure(action: () => void) {
  try {
    action();
  } catch {
    // The runtime has already reported the terminal fault.
  }
}

function reportSaveFailure(context: ExternalGameContext, error: unknown) {
  if (context.saveFailed) queueMicrotask(() => context.saveFailed?.());
  else if (context.fail) queueMicrotask(() => context.fail?.(new Error('The game engine could not save.')));
  else throw error;
}

function reportRuntimeFailure(context: ExternalGameContext, startup: boolean, code?: 'runtime-out-of-memory') {
  const message = shimErrorMessage(startup ? 'startup' : 'runtime', code);
  queueMicrotask(() => {
    if (code) context.fail?.(new Error(message), code);
    else context.fail?.(new Error(message));
  });
}

/** Builds the family lifecycle for the SDK's existing external game and save transport. */
export function createEmscriptenExternalAdapter(
  raw: EmscriptenRuntimeConfigV1,
  boot = bootEmscripten,
): ExternalGameAdapter {
  const config = emscriptenRuntimeConfigV1Schema.parse(raw);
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
      ...(config.runtime?.kind === 'prebuilt' ? { keyboardAlias: alternateKeyCode } : {}),
      // The linked SDL drivers use the host bridge for keyboard and physical gamepad input.
      disableNativeReaders: () => () => undefined,
      release: () =>
        ignoreReportedFailure(() => runtime?.dispatchInput({ playerIndex: 0, actions: {}, cancelPending: true })),
    },
    ...(config.save
      ? {
          storage: {
            config: config.save,
            canCapture: () => checkpointReached,
            beforeCapture: () => runtime?.prepareSaveCapture?.(),
          },
        }
      : {}),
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
            reportError: (kind, code) => reportRuntimeFailure(context, !startupSettled || kind === 'startup', code),
          },
          {
            storage: context.storage,
            onRenderedFrame: context.renderedFrame,
            onStorageAttached() {
              context.storage?.checkpointMemfs();
              checkpointReached = true;
            },
            onSaveSnapshot() {
              context.storage?.checkpointMemfs();
            },
            onSaveFailure: (error) => reportSaveFailure(context, error),
            onSaveCheckpoint() {
              if (!context.storage) return;
              try {
                if (config.runtime?.kind !== 'prebuilt') context.storage.checkpointMemfs();
              } catch (error) {
                reportSaveFailure(context, error);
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
    ...(config.runtime?.kind === 'prebuilt' ? { prepareDispose: () => runtime?.prepareDispose?.() } : {}),
    dispose() {
      const closing = runtime;
      runtime = undefined;
      checkpointReached = false;
      closing?.dispose();
    },
  };
}
