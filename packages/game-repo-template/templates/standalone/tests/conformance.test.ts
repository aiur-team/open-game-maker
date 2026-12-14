import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import { createShimHostV1 } from '@gm/sdk/shim-core';
import { test } from 'vitest';

import { createEngine } from '../generated/upstream/engine.js';
import { sourcePins, stage } from '../scripts/stage.ts';
import { adapter } from '../src/adapter.js';
import { registerShimConformance, type ShimConformanceFixture, type ShimObservation } from './kit/conformance.js';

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

const fixture: ShimConformanceFixture = {
  name: 'standalone',
  saved: sample,
  stages: true,
  open() {
    const inputs = new Set<(dt: number, frames: ActionFrame[]) => void>();
    const ticks = new Set<() => void>();
    const volumes = new Set<(settings: PlayerSettings) => void>();
    const order: ShimObservation['order'][number][] = [];
    const counts = { completions: 0, progress: 0, renderedFrames: 0, inputDowns: 0, inputUps: 0, hostPauses: 0 };
    let registrations = 0;
    let startupHold = true;
    let paused = true;
    let pauseRequested = false;
    let held = false;
    let tick = 0;

    function subscribe<T>(set: Set<T>, callback: T): () => void {
      set.add(callback);
      registrations += 1;
      return () => {
        if (set.delete(callback)) registrations -= 1;
      };
    }

    const engine = createEngine();
    const host = createShimHostV1<number[]>(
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
    const shim = adapter.boot(
      {
        title: 'Fixture',
        engine: {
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
        },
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
    shim.setPaused(true);

    function dispatch(actions: ActionFrame['actions'], cancelPending = false) {
      const frame: ActionFrame = { playerIndex: 0, tick: tick++, source: 'gamepad', actions, cancelPending };
      for (const callback of inputs) callback(1 / 60, [frame]);
    }

    function setPaused(value: boolean) {
      paused = value;
      shim.setPaused(value);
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
          registrations,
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
      dispose() {
        shim.dispose();
        host.dispose();
      },
      close() {
        shim.dispose();
        host.dispose();
      },
      save: {
        restore(save) {
          try {
            shim.restore({ saveSchemaVersion: save.format, data: [...save.bytes] });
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
      },
      stage: { rejectInvalidInput: badPin },
    };
  },
};

registerShimConformance(test, fixture);
