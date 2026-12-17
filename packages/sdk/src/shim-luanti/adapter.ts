import type { GameManifest } from '@ogm/contracts';

import {
  SHIM_PROTOCOL_VERSION,
  type ShimAdapterV1,
  type ShimHostV1,
  type ShimRuntimeV1,
} from '../shim-core/contract.js';
import {
  createPauseSource,
  createResumeGate,
  serializePausePort,
  type PauseSource,
} from '../shim-core/pausable-timeout.js';
import { loadLuantiRuntime, luantiManifestFields, type LuantiFeatures } from './features.js';
import {
  createLuantiAdapter,
  type LuantiCallbacks,
  type LuantiConfig,
  type LuantiMemory,
  type LuantiPack,
  type WithQuiescentWorld,
} from './runtime.js';
import { decodeLuantiSave, encodeLuantiSave } from './save.js';

/** The game owns the disposable frame and must supply a native simulation pause. */
export interface LuantiV1Port {
  open(callbacks: LuantiCallbacks, signal: AbortSignal): Promise<LuantiMemory>;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export interface LuantiV1Config {
  runtime: LuantiConfig;
  features: LuantiFeatures;
  packs: readonly LuantiPack[];
  port: LuantiV1Port;
  /** Must hold native simulation and flush writes while awaiting the capture callback. */
  withQuiescentWorld: WithQuiescentWorld;
}

const capabilities = { input: false, audio: false, saves: true } as const;
export type LuantiV1Runtime = ShimRuntimeV1<Uint8Array, typeof capabilities> & { readonly startup: Promise<void> };

function waitUntilStopped<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void operation.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function waitForResume(pause: PauseSource, signal: AbortSignal): Promise<void> {
  while (pause.isPaused()) {
    const resume = createResumeGate(pause);
    try {
      await waitUntilStopped(
        new Promise<void>((resolve) => {
          if (!resume.defer(resolve)) resolve();
        }),
        signal,
      );
    } finally {
      resume.dispose();
    }
  }
}

function reportFailure(host: ShimHostV1<Uint8Array>, dispose: () => void, kind: 'startup' | 'runtime'): void {
  try {
    dispose();
  } catch {
    // Preserve the engine failure if frame disposal also fails.
  }
  try {
    host.reportError?.(kind);
  } catch {
    // Reporting must not replace the original engine failure.
  }
}

function guardedCallbacks(callbacks: LuantiCallbacks, isDisposed: () => boolean, onExit: () => void): LuantiCallbacks {
  return Object.fromEntries(
    Object.entries(callbacks).map(([name, callback]) => [
      name,
      (...args: unknown[]) => {
        if (isDisposed()) return;
        try {
          (callback as (...values: unknown[]) => void)(...args);
        } catch (error) {
          onExit();
          throw error;
        }
        if (name === 'emloop_exited') onExit();
      },
    ]),
  ) as unknown as LuantiCallbacks;
}

function createCapture(options: {
  adapter: ReturnType<typeof createLuantiAdapter>;
  startup: Promise<void>;
  withQuiescentWorld: WithQuiescentWorld;
  signal: AbortSignal;
  dispose(): void;
  isDisposed(): boolean;
}) {
  let capturing = false;
  return async () => {
    await options.startup;
    if (options.isDisposed()) throw new DOMException('Luanti frame disposed', 'AbortError');
    if (capturing) throw new Error('Luanti is not available for a snapshot');
    capturing = true;
    let nativeFailure: unknown;
    try {
      let data;
      try {
        data = await waitUntilStopped(
          options.adapter.capture(options.withQuiescentWorld, {
            signal: options.signal,
            onUnsafe(error) {
              nativeFailure = error;
              try {
                options.dispose();
              } catch {
                // Preserve the native capture failure.
              }
            },
          }),
          options.signal,
        );
      } catch (error) {
        throw nativeFailure ?? error;
      }
      return await encodeLuantiSave(data);
    } finally {
      capturing = false;
    }
  };
}

function prepareLuanti(config: LuantiV1Config, runtimeConfig: LuantiConfig) {
  try {
    return {
      adapter: createLuantiAdapter(runtimeConfig),
      packs: config.packs.map(({ name, bytes }) => ({ name, bytes: bytes.slice() })),
    };
  } catch (error) {
    try {
      config.port.dispose();
    } catch {
      // Preserve the configuration failure after attempting to discard the frame.
    }
    throw error;
  }
}

function bootLuantiV1(config: LuantiV1Config, host: ShimHostV1<Uint8Array>): LuantiV1Runtime {
  const runtimeConfig = { ...config.runtime };
  const features = { ...config.features };
  const port = config.port;
  const withQuiescentWorld = config.withQuiescentWorld;
  const { adapter, packs } = prepareLuanti(config, runtimeConfig);
  const controller = new AbortController();
  const pause = createPauseSource();
  let disposed = false;
  let opened = false;
  let started = false;
  let paused = false;
  const setPortPaused = serializePausePort(port, () => disposed);
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    controller.abort(new DOMException('Luanti frame disposed', 'AbortError'));
    port.dispose();
  };
  const callbacks = guardedCallbacks(
    adapter.callbacks,
    () => disposed,
    () => {
      reportFailure(host, dispose, started ? 'runtime' : 'startup');
    },
  );
  const startup = (async () => {
    host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    loadLuantiRuntime(features, () => undefined);
    const restore = host.startupRestore;
    const previous =
      restore?.kind === 'pending'
        ? await waitUntilStopped(restore.wait(), controller.signal)
        : restore?.kind === 'available'
          ? restore.save
          : undefined;
    const save = await waitUntilStopped(decodeLuantiSave(previous, runtimeConfig), controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    const timer = setTimeout(
      () => controller.abort(new DOMException('Luanti runtime load timed out', 'TimeoutError')),
      runtimeConfig.timeoutMs,
    );
    let memory: LuantiMemory;
    try {
      memory = await waitUntilStopped(
        Promise.resolve(loadLuantiRuntime(features, () => port.open(callbacks, controller.signal))),
        controller.signal,
      );
    } finally {
      clearTimeout(timer);
    }
    if (controller.signal.aborted) throw controller.signal.reason;
    opened = true;
    setPortPaused(paused);
    if (!disposed && !paused) pause.set(false);
    if (controller.signal.aborted) throw controller.signal.reason;
    await waitUntilStopped(
      adapter.launch(memory, features, packs, save, { signal: controller.signal, pause }),
      controller.signal,
    );
    if (controller.signal.aborted) throw controller.signal.reason;
    while (pause.isPaused()) await waitForResume(pause, controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    host.ready();
    if (controller.signal.aborted) throw controller.signal.reason;
    started = true;
  })().catch((error: unknown) => {
    if (!disposed) reportFailure(host, dispose, 'startup');
    throw error;
  });
  void startup.catch(() => undefined);
  return {
    startup,
    setPaused(value) {
      if (disposed) return;
      paused = value;
      if (value) pause.set(true);
      if (opened) {
        try {
          if (!setPortPaused(value)) return;
        } catch (error) {
          reportFailure(host, dispose, started ? 'runtime' : 'startup');
          throw error;
        }
      }
      if (!disposed && !paused) pause.set(false);
    },
    captureSave: createCapture({
      adapter,
      startup,
      withQuiescentWorld,
      signal: controller.signal,
      dispose,
      isDisposed: () => disposed,
    }),
    dispose,
  };
}

export const luantiV1Adapter = {
  family: 'luanti',
  protocolVersion: SHIM_PROTOCOL_VERSION,
  capabilities,
  configureManifest(manifest: GameManifest) {
    return {
      ...manifest,
      wasmRuntime: { ...manifest.wasmRuntime, ...luantiManifestFields.wasmRuntime },
      luantiRuntime: luantiManifestFields.luantiRuntime,
    };
  },
  boot: bootLuantiV1,
} satisfies ShimAdapterV1<LuantiV1Config, Uint8Array, typeof capabilities>;
