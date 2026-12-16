import type { ActionFrame, GameManifest, PlayerSettings, SaveData } from '@ogm/contracts';
import { createExternalShim, type ShimAdapterV1, type ShimRuntimeV1 } from '@gm/sdk/shim-core';

import type { Engine } from '../generated/upstream/engine.js';

export const SAVE_SCHEMA = 1;

export type AdapterConfig = {
  title: string;
  engine: Engine;
  onStep(callback: () => void): () => void;
  draw(engine: Engine): void;
  requestPause(): void;
};

export type AdapterRuntime = ShimRuntimeV1<number[]>;

export function saveBytes(save: SaveData<unknown>): number[] {
  const { saveSchemaVersion, data } = save;
  if (
    saveSchemaVersion !== SAVE_SCHEMA ||
    !Array.isArray(data) ||
    data.length !== 3 ||
    data.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
  ) {
    throw new Error('Unsupported save');
  }
  return data as number[];
}

function restoredBytes(saved: string): number[] {
  try {
    return saveBytes({ saveSchemaVersion: SAVE_SCHEMA, data: JSON.parse(saved) });
  } catch {
    throw new Error('Unsupported save');
  }
}

export const adapter = {
  family: 'standalone-fixture',
  protocolVersion: 1,
  capabilities: { input: true, audio: true, saves: true } as const,
  configureManifest: (manifest, config) => ({ ...manifest, title: config.title }),
  boot(config, host): AdapterRuntime {
    const { engine } = config;
    let paused = false;
    let disposed = false;
    let started = false;
    let startHeld = false;
    let settings: PlayerSettings = { volume: 1, mute: false, textScale: 1, reduceMotion: false };
    const stops: (() => void)[] = [];
    const applyGain = () => engine.setGain(paused || disposed || settings.mute ? 0 : settings.volume);
    const release = () => {
      startHeld = false;
      engine.hold(false);
      engine.steer(0);
    };

    const runtime: AdapterRuntime = {
      setPaused(value) {
        paused = value;
        if (paused) release();
        applyGain();
      },
      setVolume(next) {
        settings = next;
        applyGain();
      },
      dispatchInput(frame: ActionFrame) {
        if (paused || disposed || frame.playerIndex !== 0) return;
        if (frame.cancelPending) return release();
        const move = frame.actions.move;
        engine.hold(frame.actions.a === true);
        engine.steer(typeof move === 'object' ? move.x : 0);
        const start = frame.actions.start === true;
        if (start && !startHeld) config.requestPause();
        startHeld = start;
      },
      captureSave: () => ({ saveSchemaVersion: SAVE_SCHEMA, data: engine.read() }),
      dispose() {
        if (disposed) return;
        disposed = true;
        release();
        applyGain();
        for (const stop of stops.splice(0)) stop();
      },
    };

    host.loadProgress({ phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
    stops.push(host.settings.onChange(runtime.setVolume));
    // Subscribed before the tick, so a step sees that step's input.
    stops.push(host.onInput(runtime.dispatchInput));
    stops.push(
      config.onStep(() => {
        if (paused || disposed) return;
        const first = !started;
        if (first) {
          started = true;
          engine.start();
        }
        engine.step();
        config.draw(engine);
        if (first) host.ready();
      }),
    );
    return runtime;
  },
} satisfies ShimAdapterV1<AdapterConfig, number[]>;

/** Connect this engine to the external-game lifecycle and its scoped save storage. */
export function createExternalGame(
  manifest: GameManifest,
  engine: Engine,
  config: Pick<AdapterConfig, 'title' | 'onStep' | 'draw'>,
) {
  let storage: Storage | undefined;
  return createExternalShim<number[]>({
    actions: Object.keys(manifest.inputs.actions),
    pauseAction: 'start',
    ...(manifest.saves
      ? {
          waitForCheckpoint: true,
          storage: {
            config: {
              saveSchemaVersion: SAVE_SCHEMA,
              compatibility: {
                upstream: 'standalone-fixture',
                engine: 'standalone-fixture',
                game: manifest.id,
                mods: [],
                shim: 'standalone-v1',
                format: 'standalone-state-v1',
                namespace: manifest.id,
              },
              localStorage: ['save'],
              validateLocalStorage(values) {
                const saved = values.get('save');
                if (saved === undefined) return false;
                restoredBytes(saved);
                return true;
              },
            },
            beforeCapture() {
              if (!storage) throw new Error('Standalone save storage is unavailable');
              storage.setItem('save', JSON.stringify(engine.read()));
            },
          },
        }
      : {}),
    start(context, host, checkpoint) {
      storage = context.storage?.localStorage;
      if (manifest.saves && !storage) throw new Error('Standalone save storage is unavailable');
      const saved = storage?.getItem('save');
      if (saved != null) engine.write(restoredBytes(saved));
      let firstFrame = false;
      const runtime = adapter.boot(
        {
          ...config,
          engine,
          draw(nextEngine) {
            config.draw(nextEngine);
            if (firstFrame) context.renderedFrame();
          },
          requestPause() {
            // External input owns pause when it can also send menu-resume pulses.
            if (!context.host.capabilities.has('host.pause') || !context.host.capabilities.has('host.menuResume')) {
              context.host.requestPause?.();
            }
          },
        },
        {
          ...host,
          ready() {
            host.ready();
            firstFrame = true;
            context.renderedFrame();
            checkpoint();
          },
        },
      );
      runtime.setPaused(context.isPaused());
      return { runtime };
    },
  });
}
