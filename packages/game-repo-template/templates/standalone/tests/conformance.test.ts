import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ActionFrame, GameManifest, HostApi, PlayerSettings } from '@ogm/contracts';
import { createShimHostV1 } from '@gm/sdk/shim-core';
import { registerShimConformance, type ShimConformanceFixture, type ShimObservation } from 'ogm-shim-kit';
import { test } from 'vitest';

import { createEngine } from '../generated/upstream/engine.js';
import { sourcePins, stage } from '../scripts/stage.ts';
import { createGame } from '../src/adapter.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const sample = { format: 1, bytes: [19, 128, 27], slot: 'slot-1' };

async function badPin() {
  const out = await mkdtemp(join(tmpdir(), 'stage-'));
  try {
    const pins = await sourcePins(root);
    const inputs = pins.inputs.map((input) => ({ ...input, sha256: '0'.repeat(64) }));
    const rejected = await stage.stage({ root, out }, { ...pins, inputs }).then(
      () => false,
      () => true,
    );
    return { rejected, outputs: (await readdir(out)).length };
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}

/** Everything the host and the game do, as the kit observes it. */
function createRig() {
  const inputs = new Set<(dt: number, frames: ActionFrame[]) => void>();
  const ticks = new Set<() => void>();
  const volumes = new Set<(settings: PlayerSettings) => void>();
  const order: ShimObservation['order'][number][] = [];
  const counts = { completions: 0, progress: 0, renderedFrames: 0, inputDowns: 0, inputUps: 0, hostPauses: 0 };
  let registrations = 0;
  let startupHold = true;
  let paused = true;
  let pauseRequested = false;
  let tick = 0;

  function subscribe<T>(set: Set<T>, callback: T): () => void {
    set.add(callback);
    registrations += 1;
    return () => {
      if (set.delete(callback)) registrations -= 1;
    };
  }

  return { inputs, ticks, volumes, order, counts, subscribe, registrations: () => registrations };
}

type Rig = ReturnType<typeof createRig>;

function createHost({ inputs, volumes, order, counts, subscribe }: Rig) {
  return createShimHostV1<number[]>(
    {
      onStep: (callback) => subscribe(inputs, callback),
      send: (event: string) => {
        if (event === 'load.progress') counts.progress += 1;
        if (event === 'load.done') {
          counts.completions += 1;
          order.push('complete');
        }
      },
      host: {
        capabilities: new Set(),
        viewport: {
          current: () => ({
            w: 320,
            h: 180,
            dpr: 1,
            orientation: 'landscape',
            safe: { top: 0, right: 0, bottom: 0, left: 0 },
          }),
          onChange: () => () => undefined,
        },
        settings: { onChange: (callback) => subscribe(volumes, callback) },
      },
      hooks: { ready: false },
    },
    {
      loadReport: () => ({
        ms: 0,
        fetchedBytes: 0,
        cachedBytes: 0,
        fetchedFiles: 0,
        cachedFiles: 0,
        persisted: null,
      }),
    },
  );
}

/** The game under test, over an engine that reports what reaches it. */
function createCountedGame({ order, counts }: Rig) {
  const engine = createEngine();
  let held = false;
  const game = createGame({ saves: true } as GameManifest, {
    ...engine,
    start() {
      order.push('engine-read');
      engine.start();
    },
    write(bytes) {
      engine.write(bytes);
      order.push('restore');
    },
    hold(next) {
      if (next !== held) counts[next ? 'inputDowns' : 'inputUps'] += 1;
      held = next;
      engine.hold(next);
    },
  });
  return { engine, game };
}

function saveFixture(
  instance: Awaited<ReturnType<ReturnType<typeof createGame>['module']['mount']>>,
  shim: ReturnType<ReturnType<typeof createGame>['boot']>,
): NonNullable<Awaited<ReturnType<ShimConformanceFixture['open']>>['save']> {
  return {
    restore(save) {
      try {
        instance.restore({ saveSchemaVersion: save.format, data: [...save.bytes] });
        return true;
      } catch {
        return false;
      }
    },
    async capture() {
      const save = await shim.captureSave();
      return { format: save.saveSchemaVersion, bytes: save.data, slot: sample.slot };
    },
    async reopen(save) {
      const fresh = await fixture.open();
      try {
        await fresh.save!.restore(save);
        await fresh.releaseStartup();
        await fresh.advance(1);
        return await fresh.save!.capture();
      } finally {
        await fresh.close();
      }
    },
  };
}

const fixture: ShimConformanceFixture = {
  name: 'standalone',
  saved: sample,
  stages: true,
  async open() {
    const rig = createRig();
    const { inputs, ticks, volumes, order, counts, subscribe } = rig;
    let startupHold = true;
    let paused = true;
    let pauseRequested = false;
    let tick = 0;

    const host = createHost(rig);
    const { engine, game } = createCountedGame(rig);
    // The SDK mounts the module and holds it paused before the adapter boots.
    const instance = await game.module.mount({} as HostApi, undefined);
    instance.pause();
    const shim = game.boot(
      {
        title: 'Fixture',
        onStep: (callback) => subscribe(ticks, callback),
        draw() {
          counts.renderedFrames += 1;
          if (counts.renderedFrames === 1) order.push('render');
        },
        requestPause: () => {
          pauseRequested = true;
        },
      },
      host,
    );

    function dispatch(actions: ActionFrame['actions'], cancelPending = false) {
      const frame: ActionFrame = { playerIndex: 0, tick: tick++, source: 'gamepad', actions, cancelPending };
      for (const callback of inputs) callback(1 / 60, [frame]);
    }

    function setPaused(value: boolean) {
      paused = value;
      if (value) instance.pause();
      else instance.resume();
    }

    return {
      observe: () => {
        const state = engine.state();
        return {
          ...counts,
          order: [...order],
          bridgeReady: true,
          startupHold,
          held: state.held,
          gain: state.gain,
          gameTicks: state.ticks,
          audioTicks: state.audioTicks,
          nativeInputs: 0,
          nativePauses: 0,
          registrations: rig.registrations(),
        };
      },
      releaseStartup() {
        startupHold = false;
        setPaused(false);
      },
      advance(opportunities) {
        for (let index = 0; index < opportunities; index++) for (const callback of ticks) callback();
      },
      press: (down) => dispatch({ a: down }),
      pause(source) {
        if (source === 'start') dispatch({ start: true });
        if (source === 'escape' || pauseRequested) {
          pauseRequested = false;
          if (!paused) counts.hostPauses += 1;
          setPaused(true);
        }
      },
      resume() {
        setPaused(false);
        dispatch({ start: false });
      },
      blur: () => dispatch({}, true),
      setVolume(volume, mute) {
        for (const callback of volumes) callback({ volume, mute, textScale: 1, reduceMotion: false });
      },
      // Only the game's own teardown: the host's would hide a subscription the adapter kept.
      dispose: () => instance.dispose(),
      close() {
        instance.dispose();
        host.dispose();
      },
      save: saveFixture(instance, shim),
      stage: { rejectInvalidInput: badPin },
    };
  },
};

registerShimConformance(test, fixture);
