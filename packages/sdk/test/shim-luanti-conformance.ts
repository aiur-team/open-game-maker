import type { SaveData, Viewport } from '@ogm/contracts';

import type {
  ShimConformanceFixture,
  ShimConformanceSession,
  ShimObservation,
  ShimSaveSample,
} from '../../gm-verify/src/shims/conformance.js';
import type { ShimHostV1 } from '../src/shim-core/contract.js';
import {
  luantiV1Adapter,
  type LuantiCallbacks,
  type LuantiMemory,
  type LuantiSave,
  type LuantiV1Runtime,
  type LuantiV1Port,
} from '../src/shim-luanti/index.js';
import { decodeLuantiSave, encodeLuantiSave } from '../src/shim-luanti/save.js';

const sample: ShimSaveSample = { format: 1, bytes: [4, 5], slot: 'world' };
const viewport: Viewport = {
  w: 800,
  h: 600,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};
const config = {
  gameId: 'mineclonia',
  gameRevision: 'game-rev',
  engineRevision: 'engine-rev',
  worldName: 'world',
  maxWorldBytes: 64,
  timeoutMs: 1000,
};

function observation() {
  const order: ShimObservation['order'][number][] = [];
  const observed: ShimObservation = {
    bridgeReady: true,
    startupHold: true,
    progress: 0,
    renderedFrames: 0,
    completions: 0,
    order,
    inputDowns: 0,
    inputUps: 0,
    nativeInputs: 0,
    held: false,
    hostPauses: 0,
    nativePauses: 0,
    gameTicks: 0,
    audioTicks: 0,
    gain: 0,
    registrations: 0,
  };
  return { observed, order };
}

function nativePeer(observed: ShimObservation, order: ShimObservation['order'][number][]) {
  let resolveMain!: () => void;
  const main = new Promise<void>((resolve) => {
    resolveMain = resolve;
  });
  let callbacks!: LuantiCallbacks;
  let paused = false;
  let disposed = false;
  let opens = 0;
  let nativeSave = new Uint8Array();
  const heap = new Uint8Array(8192);
  const heap32 = new Uint32Array(heap.buffer);
  let pointer = 128;
  const memory: LuantiMemory = {
    heapU8: () => heap,
    heapU32: () => heap32,
    malloc(size) {
      const result = pointer;
      pointer += Math.ceil(size / 4) * 4;
      return result;
    },
    free() {},
    cwrap:
      (name) =>
      (...args) => {
        queueMicrotask(() => {
          if (name === 'emloop_init_fs') callbacks.emloop_fs_ready(0);
          if (name === 'emloop_install_pack') callbacks.emloop_pack_installed(args[0] as string, 1);
          if (name === 'emloop_upload_world_check') {
            const begin = args[1] as number;
            nativeSave = heap.slice(begin, begin + (args[2] as number));
            callbacks.emloop_upload_world_checked(args[0] as number, 'world', 0, null);
          }
          if (name === 'emloop_upload_world_install') callbacks.emloop_upload_world_done(args[0] as number, null);
          if (name === 'emloop_invoke_main') {
            order.push('engine-read');
            resolveMain();
          }
          if (name === 'emloop_zip_world') {
            heap.set(nativeSave, 16);
            callbacks.emloop_world_zip_chunk(args[0] as number, 16, nativeSave.length);
            callbacks.emloop_world_zip_done(args[0] as number, null);
          }
        });
      },
  };
  return {
    main,
    draw: () => callbacks.irrlicht_first_frame(),
    isPaused: () => paused,
    isDisposed: () => disposed,
    openCount: () => opens,
    port: {
      async open(next: LuantiCallbacks) {
        callbacks = next;
        opens++;
        observed.registrations++;
        return memory;
      },
      setPaused(value: boolean) {
        paused = value;
      },
      dispose() {
        disposed = true;
        observed.registrations = 0;
      },
    },
  };
}

type RestoreSlot = { released: boolean; save?: LuantiSave };

function launchConfig(port: LuantiV1Port) {
  return {
    runtime: config,
    features: { crossOriginIsolated: true, sharedArrayBuffer: true, jspi: true, offscreenCanvas: true, webgl2: true },
    packs: [{ name: 'base', bytes: new Uint8Array([1]) }],
    port,
    withQuiescentWorld: <T>(capture: () => Promise<T>) => capture(),
  };
}

async function rejectInFreshAdapter(save: ShimSaveSample): Promise<boolean> {
  const { observed, order } = observation();
  const native = nativePeer(observed, order);
  const packed = await encodeLuantiSave({
    format: 1,
    gameId: config.gameId,
    gameRevision: config.gameRevision,
    engineRevision: config.engineRevision,
    worldName: config.worldName,
    bytes: Uint8Array.from(save.bytes),
  });
  const host: ShimHostV1<Uint8Array> = {
    capabilities: new Set(),
    viewport: { current: () => viewport, onChange: () => () => undefined },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    startupRestore: { kind: 'available', save: { ...packed, saveSchemaVersion: save.format } },
    loadProgress() {},
    ready() {},
  };
  const candidate = luantiV1Adapter.boot(launchConfig(native.port), host);
  try {
    await candidate.startup;
    return true;
  } catch {
    if (native.openCount() !== 0) throw new Error('Invalid Luanti save reached the native runtime');
    return false;
  } finally {
    candidate.dispose();
  }
}

function saveDriver(runtime: LuantiV1Runtime, slot: RestoreSlot, order: ShimObservation['order'][number][]) {
  return {
    async restore(save: ShimSaveSample) {
      if (slot.released) return save.format === 1 ? false : rejectInFreshAdapter(save);
      if (save.format !== 1 || save.slot !== sample.slot) return false;
      slot.save = {
        format: 1,
        gameId: config.gameId,
        gameRevision: config.gameRevision,
        engineRevision: config.engineRevision,
        worldName: config.worldName,
        bytes: Uint8Array.from(save.bytes),
      };
      order.push('restore');
      return true;
    },
    async capture(): Promise<ShimSaveSample> {
      const packed = await runtime.captureSave();
      const save = await decodeLuantiSave(packed, config);
      if (!save) throw new Error('Luanti capture was empty');
      return { format: packed.saveSchemaVersion, bytes: Array.from(save.bytes), slot: sample.slot };
    },
    async reopen(save: ShimSaveSample) {
      const fresh = await luantiV1Conformance.open();
      try {
        if (!(await fresh.save!.restore(save))) throw new Error('Fresh Luanti restore rejected');
        await fresh.releaseStartup();
        await fresh.advance(1);
        return await fresh.save!.capture();
      } finally {
        await fresh.close();
      }
    },
  };
}

function openLuantiFixture(): ShimConformanceSession {
  let resolveRestore!: (save: SaveData<Uint8Array> | undefined) => void;
  const pendingRestore = new Promise<SaveData<Uint8Array> | undefined>((resolve) => {
    resolveRestore = resolve;
  });
  const slot: RestoreSlot = { released: false };
  const { observed, order } = observation();
  const native = nativePeer(observed, order);
  const host: ShimHostV1<Uint8Array> = {
    capabilities: new Set(),
    viewport: { current: () => viewport, onChange: () => () => undefined },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    startupRestore: { kind: 'pending', wait: () => pendingRestore },
    loadProgress: () => {
      observed.progress++;
    },
    ready: () => {
      observed.completions++;
      order.push('complete');
    },
  };
  const runtime = luantiV1Adapter.boot(launchConfig(native.port), host);
  return {
    observe: () => ({ ...observed, order: [...order] }),
    async releaseStartup() {
      slot.released = true;
      observed.startupHold = false;
      resolveRestore(slot.save ? await encodeLuantiSave(slot.save) : undefined);
    },
    async advance(opportunities) {
      if (native.isDisposed()) return;
      await native.main;
      if (opportunities > 0 && !observed.renderedFrames) {
        observed.renderedFrames++;
        order.push('render');
        native.draw();
        await runtime.startup;
      }
      if (!native.isPaused()) observed.gameTicks += opportunities;
    },
    press() {},
    pause() {
      observed.hostPauses++;
      runtime.setPaused(true);
    },
    resume: () => runtime.setPaused(false),
    blur() {},
    setVolume() {},
    dispose: runtime.dispose,
    close: runtime.dispose,
    save: saveDriver(runtime, slot, order),
  };
}

export const luantiV1Conformance: ShimConformanceFixture = {
  name: 'Luanti V1 synthetic',
  saved: sample,
  open: openLuantiFixture,
};
