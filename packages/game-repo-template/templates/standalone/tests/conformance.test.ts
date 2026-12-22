import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { GameManifest, PlayerSettings } from '@ogm/contracts';
import { createExternalStorage, type ExternalGameContext } from '@gm/sdk/external';
import { registerShimConformance, type ShimConformanceFixture, type ShimObservation } from 'ogm-shim-kit';
import { expect, test } from 'vitest';

import manifestJson from '../gm.manifest.json' with { type: 'json' };
import { createEngine } from '../generated/upstream/engine.js';
import { sourcePins, stage } from '../scripts/stage.ts';
import { createExternalGame } from '../src/adapter.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = manifestJson as unknown as GameManifest;
const seed = [19, 128, 27];
const quietConfig = { title: 'Fixture', onStep: () => () => undefined, draw() {} };
const seedAdapter = createExternalGame(manifest, createEngine(), quietConfig);
const seedStorage = createExternalStorage(seedAdapter.storage!.config);
seedStorage.localStorage!.setItem('save', JSON.stringify(seed));
const seedSave = await seedStorage.capture();
seedStorage.dispose();
const sample = { format: seedSave.saveSchemaVersion, bytes: Array.from(seedSave.data), slot: 'slot-1' };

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

function createRig() {
  const ticks = new Set<() => void>();
  const volumes = new Set<(settings: PlayerSettings) => void>();
  const order: ShimObservation['order'][number][] = [];
  const counts = { completions: 0, progress: 1, renderedFrames: 0, inputDowns: 0, inputUps: 0, hostPauses: 0 };
  let registrations = 0;

  function subscribe<T>(set: Set<T>, callback: T): () => void {
    set.add(callback);
    registrations += 1;
    return () => {
      if (set.delete(callback)) registrations -= 1;
    };
  }

  return { ticks, volumes, order, counts, subscribe, registrations: () => registrations };
}

type Rig = ReturnType<typeof createRig>;

function createCountedEngine({ order, counts }: Rig) {
  const engine = createEngine();
  let held = false;
  return {
    ...engine,
    start() {
      order.push('engine-read');
      engine.start();
    },
    write(bytes: readonly number[]) {
      engine.write(bytes);
      order.push('restore');
    },
    hold(next: boolean) {
      if (next !== held) counts[next ? 'inputDowns' : 'inputUps'] += 1;
      held = next;
      engine.hold(next);
    },
  };
}

function observe(rig: Rig, engine: ReturnType<typeof createEngine>, startupHold: boolean): ShimObservation {
  const state = engine.state();
  return {
    ...rig.counts,
    order: [...rig.order],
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
}

function saveFixture(
  adapter: ReturnType<typeof createExternalGame>,
  storage: ReturnType<typeof createExternalStorage>,
  hasStarted: () => boolean,
): NonNullable<Awaited<ReturnType<ShimConformanceFixture['open']>>['save']> {
  return {
    async restore(save) {
      if (hasStarted() || save.slot !== sample.slot) return false;
      try {
        await storage.restore({ saveSchemaVersion: save.format, data: Uint8Array.from(save.bytes) });
        return true;
      } catch {
        return false;
      }
    },
    async capture() {
      if (adapter.storage!.canCapture?.() === false) throw new Error('No checkpoint yet');
      await adapter.storage!.beforeCapture?.();
      const save = await storage.capture();
      return { format: save.saveSchemaVersion, bytes: Array.from(save.data), slot: sample.slot };
    },
    async reopen(save) {
      const fresh = await fixture.open();
      try {
        if (!(await fresh.save!.restore(save))) throw new Error('Fresh fixture rejected its save');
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
    const { ticks, volumes, order, counts, subscribe } = rig;
    const engine = createCountedEngine(rig);
    let startupHold = true;
    let paused = true;
    let started = false;
    let pauseRequested = false;
    let observedFrames = 0;
    const adapter = createExternalGame(manifest, engine, {
      title: 'Fixture',
      onStep: (callback) => subscribe(ticks, callback),
      draw() {
        counts.renderedFrames += 1;
        if (counts.renderedFrames === 1) order.push('render');
      },
    });
    const storage = createExternalStorage(adapter.storage!.config);
    const context = {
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
        settings: { onChange: (callback: (settings: PlayerSettings) => void) => subscribe(volumes, callback) },
        events: { emit() {} },
        requestPause: () => {
          pauseRequested = true;
        },
      },
      storage,
      isPaused: () => paused,
      progress: () => counts.progress++,
      firstFrame: () => {
        counts.completions++;
        order.push('complete');
      },
      renderedFrame() {
        if (counts.completions) observedFrames++;
      },
    } as unknown as ExternalGameContext;

    return {
      observe: () => observe(rig, engine, startupHold),
      async releaseStartup() {
        paused = false;
        started = true;
        await adapter.start(context);
        startupHold = false;
      },
      advance(opportunities) {
        for (let index = 0; index < opportunities; index++) for (const callback of ticks) callback();
        expect(observedFrames).toBe(counts.renderedFrames);
      },
      press(down) {
        if (!paused) adapter.input.bindings.a!(down, 0);
      },
      pause(source) {
        if (source === 'start') adapter.input.bindings.start!(true, 0);
        if (source === 'escape' || pauseRequested) {
          pauseRequested = false;
          if (!paused) counts.hostPauses += 1;
          paused = true;
          adapter.input.release();
          adapter.pause();
        }
      },
      resume() {
        paused = false;
        adapter.resume();
        adapter.input.bindings.start!(false, 0);
      },
      blur: () => adapter.input.release(),
      setVolume(volume, mute) {
        for (const callback of volumes) callback({ volume, mute, textScale: 1, reduceMotion: false });
      },
      dispose: () => adapter.dispose(),
      close() {
        adapter.dispose();
        storage.dispose();
      },
      save: saveFixture(adapter, storage, () => started),
      stage: { rejectInvalidInput: badPin },
    };
  },
};

// For a LÖVE adapter, supply the same conformance session through the staged runtime and host frame.
// The core example reads real Lua counters from MEMFS and exercises host-owned input, audio and saves.
// See packages/gm-verify/test/shim-love.browser.test.ts in the pinned open-game-maker source.
registerShimConformance(test, fixture);
