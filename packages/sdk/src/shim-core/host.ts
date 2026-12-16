import type { SaveData } from '@ogm/contracts';

import type { Runtime } from '../core/runtime.js';
import type { ShimHostV1, ShimLoadReportV1, ShimStartupRestoreV1 } from './contract.js';

type SdkRuntime = Runtime<unknown, unknown>;
type ShimRuntimeHost = Pick<SdkRuntime, 'onStep' | 'send'> & {
  host: Pick<SdkRuntime['host'], 'capabilities' | 'viewport' | 'settings'>;
  hooks: Pick<SdkRuntime['hooks'], 'ready'>;
};

export interface ShimHostOptionsV1<Save> {
  loadReport(): ShimLoadReportV1;
  startupRestore?: { save: SaveData<Save> } | { pending: Promise<SaveData<Save> | undefined>; timeoutMs: number };
}

/** Use immediately after the existing headless boot attaches the bridge and before starting the engine. */
export function createShimHostV1<Save>(
  runtime: ShimRuntimeHost,
  options: ShimHostOptionsV1<Save>,
): ShimHostV1<Save> & { dispose(): void } {
  const { host, hooks } = runtime;
  hooks.ready = false;
  let disposed = false;
  let frameReported = false;
  const subscriptions = new Set<() => void>();
  let restoreCompleted = true;
  let cancelRestore: (() => void) | undefined;
  let startupRestore: ShimStartupRestoreV1<Save> | undefined;
  const restore = options.startupRestore;
  if (restore && 'save' in restore) startupRestore = { kind: 'available', save: restore.save };
  if (restore && 'pending' in restore) {
    const timeoutMs = restore.timeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) {
      throw new RangeError('Shim startup restore wait must be a finite timer delay');
    }
    restoreCompleted = false;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new DOMException('Shim startup restore timed out', 'TimeoutError')), timeoutMs);
      cancelRestore = () => reject(new DOMException('Shim host disposed during startup restore', 'AbortError'));
    });
    const result = Promise.race([restore.pending, deadline])
      .then((save) => {
        restoreCompleted = true;
        return save;
      })
      .finally(() => {
        clearTimeout(timer);
        cancelRestore = undefined;
      });
    // The bridge may reject before the adapter awaits restore. Keep the error for that await.
    void result.catch(() => undefined);
    startupRestore = { kind: 'pending', wait: () => result };
  }

  function scoped(register: () => () => void): () => void {
    if (disposed) return () => undefined;
    const unsubscribe = register();
    if (disposed) {
      unsubscribe();
      return () => undefined;
    }
    const stop = () => {
      if (subscriptions.delete(stop)) unsubscribe();
    };
    subscriptions.add(stop);
    return stop;
  }

  return {
    capabilities: host.capabilities,
    viewport: {
      current: () => host.viewport.current(),
      onChange: (callback) => scoped(() => host.viewport.onChange(callback)),
    },
    settings: { onChange: (callback) => scoped(() => host.settings.onChange(callback)) },
    ...(startupRestore ? { startupRestore } : {}),
    onInput: (callback) =>
      scoped(() =>
        runtime.onStep((_dt, frames) => {
          for (const frame of frames) {
            if (disposed) break;
            callback(frame);
          }
        }),
      ),
    loadProgress(progress) {
      if (!disposed && !frameReported) runtime.send('load.progress', progress);
    },
    reportError(kind) {
      if (disposed) return;
      const message = kind === 'startup' ? 'The game engine could not start.' : 'The game engine stopped unexpectedly.';
      runtime.send('error', { code: 'runtime_failed', message });
    },
    ready() {
      if (disposed || frameReported) return;
      if (!restoreCompleted) throw new Error('Shim startup restore must complete before the first frame');
      const report = options.loadReport();
      frameReported = true;
      hooks.ready = true;
      // The existing SDK boot handler translates this event to load.frame once.
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('gm-frame-ready'));
      runtime.send('load.progress', { phase: 'ready', loaded: 1, total: 1, cachedBytes: report.cachedBytes });
      runtime.send('load.done', report);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelRestore?.();
      for (const stop of subscriptions) stop();
    },
  };
}
