import type { GameManifest, Viewport } from '@ogm/contracts';

import {
  SHIM_PROTOCOL_VERSION,
  type ShimAdapterV1,
  type ShimHostV1,
  type ShimRuntimeV1,
} from '../shim-core/contract.js';
import {
  createPauseSource,
  pausableTimeout,
  serializePausePort,
  type PauseSource,
} from '../shim-core/pausable-timeout.js';
import { mountFreecivClient, type FreecivClientOptions, type FreecivClientSession } from './client.js';

/** The game owns the frame and supplies a real rendered-frame signal and native client/worker pause. */
export interface FreecivV1Port {
  observeFirstFrame(onFrame: () => void): () => void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export interface FreecivV1Config {
  client: FreecivClientOptions;
  port: FreecivV1Port;
}

const capabilities = { input: false, audio: false, saves: false } as const;
export type FreecivV1Runtime = ShimRuntimeV1<never, typeof capabilities> & {
  readonly startup: Promise<void>;
  requestSnapshot(): boolean;
  serverExited(): boolean;
};

function cleanupAll(cleanups: Array<() => void>): void {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Freeciv frame disposal failed');
}

function resizeSession(session: FreecivClientSession | undefined, view: Viewport, fail: (error: unknown) => void) {
  try {
    session?.resize(Math.round(view.w), Math.round(view.h));
  } catch (error) {
    fail(error);
  }
}

function reportFailure(host: ShimHostV1<never>, started: boolean): void {
  try {
    host.reportError?.(started ? 'runtime' : 'startup');
  } catch {
    // Reporting must not replace the original engine failure.
  }
}

function mountV1Client(client: FreecivClientOptions, pause: PauseSource, fail: (error: unknown) => void) {
  return mountFreecivClient(
    {
      ...client,
      onError(error) {
        try {
          client.onError(error);
        } finally {
          fail(error);
        }
      },
      onSaveError(error) {
        (client.onSaveError ?? client.onError).call(client, error);
      },
      onExit(code) {
        try {
          client.onExit?.(code);
        } finally {
          if (code !== 0) fail(new Error(`Freeciv server exited with status ${code}`));
        }
      },
    },
    pause,
  );
}

function bootFreecivV1(config: FreecivV1Config, host: ShimHostV1<never>): FreecivV1Runtime {
  const { client, port } = config;
  let disposed = false;
  let started = false;
  let initialized = false;
  let rendered = false;
  let paused = false;
  const setPortPaused = serializePausePort(port, () => disposed);
  let session: FreecivClientSession | undefined;
  let stopFrame = () => {};
  let stopViewport = () => {};
  const pause = createPauseSource();
  let stopTimer = () => {};
  let resolveStartup!: () => void;
  let rejectStartup!: (error: unknown) => void;
  const startup = new Promise<void>((resolve, reject) => {
    [resolveStartup, rejectStartup] = [resolve, reject];
  });
  void startup.catch(() => undefined);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    rejectStartup(new DOMException('Freeciv frame disposed', 'AbortError'));
    stopTimer();
    cleanupAll([stopFrame, stopViewport, () => session?.dispose(), () => port.dispose()]);
  };
  const fail = (error: unknown) => {
    if (disposed) return;
    rejectStartup(error);
    try {
      dispose();
    } catch {
      // Preserve the engine failure after attempting every cleanup.
    }
    reportFailure(host, started);
  };
  const finish = () => {
    if (disposed || started || !initialized || !rendered || pause.isPaused()) return;
    try {
      host.ready();
      started = true;
      stopTimer();
      resolveStartup();
    } catch (error) {
      fail(error);
    }
  };
  try {
    if (host.startupRestore) throw new Error('Freeciv V1 save restore is not supported');
    host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    let currentViewport = host.viewport.current();
    stopViewport = host.viewport.onChange((next: Viewport) => {
      currentViewport = next;
      if (!disposed) resizeSession(session, next, fail);
    });
    stopFrame = port.observeFirstFrame(() => {
      if (disposed) return;
      rendered = true;
      finish();
    });
    setPortPaused(false);
    session = mountV1Client(client, pause, fail);
    void session.started.then(() => {
      initialized = true;
      finish();
    }, fail);
    if (disposed) session.dispose();
    else {
      resizeSession(session, currentViewport, fail);
      if (!disposed)
        stopTimer = pausableTimeout(
          () => fail(new Error('Freeciv first frame timed out')),
          client.timeoutMs ?? 30_000,
          pause,
        );
    }
  } catch (error) {
    fail(error);
  }
  return {
    startup,
    setPaused(value) {
      if (disposed) return;
      paused = value;
      try {
        if (value) pause.set(true);
        if (setPortPaused(value) && !disposed && !paused) {
          pause.set(false);
          finish();
        }
      } catch (error) {
        fail(error);
        throw error;
      }
    },
    requestSnapshot: () => !disposed && (session?.requestSnapshot() ?? false),
    serverExited: () => session?.serverExited() ?? false,
    dispose,
  };
}

export const freecivV1Adapter = {
  family: 'freeciv',
  protocolVersion: SHIM_PROTOCOL_VERSION,
  capabilities,
  configureManifest(manifest: GameManifest) {
    const configured: GameManifest = {
      ...manifest,
      saves: false,
      manualSaveSlots: false,
      wasmRuntime: { ...manifest.wasmRuntime, family: 'emscripten' },
    };
    delete configured.saveSchema;
    delete configured.importedSave;
    delete configured.importedSaveMigratesFrom;
    delete configured.asyncSaves;
    return configured;
  },
  boot: bootFreecivV1,
} satisfies ShimAdapterV1<FreecivV1Config, never, typeof capabilities>;
