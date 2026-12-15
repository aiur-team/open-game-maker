import type { ActionFrame, GameManifest, GameModule, PlayerSettings, SaveData } from '@ogm/contracts';
import type { ShimAdapterV1, ShimHostV1, ShimRuntimeV1 } from '@gm/sdk/shim-core';
import { z } from 'zod';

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

/** The SDK module and the adapter around one engine, so the pause and restore wiring is what the tests drive. */
export function createGame(manifest: GameManifest, engine: Engine) {
  let shim: AdapterRuntime | undefined;
  let paused = false;
  const setPaused = (value: boolean) => {
    paused = value;
    shim?.setPaused(value);
  };
  const module: GameModule<unknown, number[]> = {
    manifest,
    designSchema: z.looseObject({}).prefault({}),
    controls: [],
    async mount() {
      return {
        pause: () => setPaused(true),
        resume: () => setPaused(false),
        dispose: () => shim?.dispose(),
        applyDesign: () => 'live',
        serialize: () => ({ saveSchemaVersion: SAVE_SCHEMA, data: engine.read() }),
        restore: (save: SaveData<number[]>) => engine.write(saveBytes(save)),
        net: {
          spawn() {},
          despawn() {},
          snapshot: () => ({ tick: 0, state: null }),
          applySnapshot() {},
          hud: () => ({}),
        },
      };
    },
  };
  return {
    module,
    boot(config: Omit<AdapterConfig, 'engine'>, host: ShimHostV1<number[]>): AdapterRuntime {
      shim = adapter.boot({ ...config, engine }, host);
      shim.setPaused(paused);
      return shim;
    },
  };
}
