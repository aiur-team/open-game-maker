import type { GameManifest } from '@ogm/contracts';

import { createExternalShim } from '../shim-core/external.js';
import { shimErrorMessage } from '../shim-core/error.js';
import { openRCT2V1Adapter, type OpenRCT2V1Config } from './adapter.js';

/** Connect a reviewed OpenRCT2 port to the external game's host lifecycle. */
export function createOpenRCT2ExternalAdapter(config: OpenRCT2V1Config, manifest: GameManifest) {
  const adapter = createExternalShim<never>({
    actions: Object.keys(manifest.inputs.actions),
    ...(manifest.inputs.actions.pause === 'button' ? { pauseAction: 'pause' } : {}),
    start(context, host) {
      let runtime: ReturnType<typeof openRCT2V1Adapter.boot> | undefined;
      try {
        runtime = openRCT2V1Adapter.boot(config, {
          ...host,
          reportError(kind, code) {
            if (kind === 'runtime' || code) {
              queueMicrotask(() => context.fail?.(new Error(shimErrorMessage(kind, code)), code));
            }
          },
        });
        runtime.setPaused(context.isPaused());
        const running = runtime;
        const abort = () => running.dispose();
        if (context.signal.aborted) {
          abort();
          throw context.signal.reason;
        }
        context.signal.addEventListener('abort', abort, { once: true });
        return {
          runtime: {
            setPaused: (paused: boolean) => running.setPaused(paused),
            dispose() {
              context.signal.removeEventListener('abort', abort);
              running.dispose();
            },
          },
          loaded: running.startup.catch(() => {
            throw new Error(shimErrorMessage('startup'));
          }),
        };
      } catch {
        try {
          runtime?.dispose();
        } catch {
          /* Do not expose private engine diagnostics. */
        }
        throw new Error(shimErrorMessage('startup'));
      }
    },
  });
  // A failed session has already reported its error through the host.
  const ignoreReportedFailure = (operation: () => void) => {
    try {
      operation();
    } catch {
      /* Keep private engine diagnostics out of the host input path. */
    }
  };
  for (const [action, binding] of Object.entries(adapter.input.bindings)) {
    adapter.input.bindings[action] = (value, player) => ignoreReportedFailure(() => binding(value, player));
  }
  const release = adapter.input.release;
  adapter.input.release = () => ignoreReportedFailure(release);
  const pause = adapter.pause;
  const resume = adapter.resume;
  adapter.pause = () => ignoreReportedFailure(pause);
  adapter.resume = () => ignoreReportedFailure(resume);
  return adapter;
}
