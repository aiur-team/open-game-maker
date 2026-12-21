import type { Viewport } from '@ogm/contracts';
import { expect, vi, type Mock } from 'vitest';

import type { ShimHostV1 } from '../shim-core/contract.js';
import type { LuantiCallbacks, LuantiMemory, LuantiSave, LuantiV1Config } from './index.js';

const viewport: Viewport = {
  w: 800,
  h: 600,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};
export const features = {
  crossOriginIsolated: true,
  sharedArrayBuffer: true,
  jspi: true,
  offscreenCanvas: true,
  webgl2: true,
};
export const runtimeConfig = {
  gameId: 'mineclonia',
  gameRevision: 'game-rev',
  engineRevision: 'engine-rev',
  worldName: 'world',
  maxWorldBytes: 64,
  timeoutMs: 1000,
};
export const saved: LuantiSave = {
  format: 1,
  gameId: runtimeConfig.gameId,
  gameRevision: runtimeConfig.gameRevision,
  engineRevision: runtimeConfig.engineRevision,
  worldName: runtimeConfig.worldName,
  bytes: new Uint8Array([4, 5]),
};

function fixtureHost(restore?: ShimHostV1<Uint8Array>['startupRestore']): ShimHostV1<Uint8Array> {
  return {
    capabilities: new Set(),
    viewport: { current: () => viewport, onChange: () => () => undefined },
    settings: { onChange: () => () => undefined },
    onInput: () => () => undefined,
    loadProgress: vi.fn(),
    ready: vi.fn(),
    reportError: vi.fn(),
    ...(restore ? { startupRestore: restore } : {}),
  };
}

function fixtureQuiescence() {
  const quiescence = vi.fn();
  const withQuiescentWorld = async <T>(capture: () => Promise<T>): Promise<T> => {
    quiescence();
    return capture();
  };
  return { quiescence, withQuiescentWorld };
}

type FixturePort = {
  open: Mock<(callbacks: LuantiCallbacks) => Promise<LuantiMemory>>;
  setPaused: Mock<(value: boolean) => void>;
  dispose: Mock<() => void>;
};

type Fixture = {
  host: ShimHostV1<Uint8Array>;
  config: LuantiV1Config & { port: FixturePort };
  port: FixturePort;
  calls: string[];
  cwraps: string[];
  firstFrame(): void;
  quiescence: Mock<() => void>;
  free: Mock<LuantiMemory['free']>;
  delayFs(): void;
  finishFs(): void;
  delayZip(): void;
  hasPendingZip(): boolean;
  mainWhilePaused(): boolean;
  isPortPaused(): boolean;
  mismatchThen(callback: () => void): void;
  finishZip(): void;
  exit(status: number): void;
};

export function fixture(restore?: ShimHostV1<Uint8Array>['startupRestore']): Fixture {
  let callbacks!: LuantiCallbacks;
  let deferFs = false;
  let deferZip = false;
  let pendingZip: number | undefined;
  let portPaused = false;
  let mainWhilePaused = false;
  let wrongWorld = false;
  let afterCheck = () => {};
  const calls: string[] = [];
  const cwraps: string[] = [];
  const heap = new Uint8Array(8192);
  const heap32 = new Uint32Array(heap.buffer);
  let pointer = 128;
  const free = vi.fn();
  const memory: LuantiMemory = {
    heapU8: () => heap,
    heapU32: () => heap32,
    malloc(size) {
      const result = pointer;
      pointer += Math.ceil(size / 4) * 4;
      return result;
    },
    free,
    cwrap: (name) => {
      cwraps.push(name);
      return (...args) => {
        calls.push(name);
        if (name === 'emloop_invoke_main') mainWhilePaused = portPaused;
        queueMicrotask(() => {
          if (name === 'emloop_init_fs' && !deferFs) callbacks.emloop_fs_ready(0);
          if (name === 'emloop_install_pack') callbacks.emloop_pack_installed(args[0] as string, 1);
          if (name === 'emloop_upload_world_check') {
            callbacks.emloop_upload_world_checked(args[0] as number, wrongWorld ? 'different' : 'world', 0, null);
            afterCheck();
          }
          if (name === 'emloop_upload_world_install') callbacks.emloop_upload_world_done(args[0] as number, null);
          if (name === 'emloop_zip_world' && deferZip) pendingZip = args[0] as number;
          if (name === 'emloop_zip_world' && !deferZip) {
            heap.set([4, 5], 16);
            callbacks.emloop_world_zip_chunk(args[0] as number, 16, 2);
            callbacks.emloop_world_zip_done(args[0] as number, null);
          }
        });
      };
    },
  };
  const port = {
    open: vi.fn(async (next: LuantiCallbacks) => {
      callbacks = next;
      return memory;
    }),
    setPaused: vi.fn((value: boolean) => {
      portPaused = value;
    }),
    dispose: vi.fn(),
  };
  const { quiescence, withQuiescentWorld } = fixtureQuiescence();
  const host = fixtureHost(restore);
  const config = {
    runtime: { ...runtimeConfig },
    features: { ...features },
    packs: [{ name: 'base', bytes: new Uint8Array([1, 2]) }],
    port,
    withQuiescentWorld,
  };
  const firstFrame = () => callbacks.irrlicht_first_frame();
  return {
    host,
    config,
    port,
    calls,
    cwraps,
    firstFrame,
    quiescence,
    free,
    delayFs: () => {
      deferFs = true;
    },
    finishFs: () => callbacks.emloop_fs_ready(0),
    delayZip: () => {
      deferZip = true;
    },
    hasPendingZip: () => pendingZip !== undefined,
    mainWhilePaused: () => mainWhilePaused,
    isPortPaused: () => portPaused,
    mismatchThen: (callback: () => void) => {
      wrongWorld = true;
      afterCheck = callback;
    },
    finishZip: () => {
      heap.set([4, 5], 16);
      callbacks.emloop_world_zip_chunk(pendingZip!, 16, 2);
      callbacks.emloop_world_zip_done(pendingZip!, null);
    },
    exit: (status: number) => callbacks.emloop_exited(status),
  };
}

export async function reachMain(f: ReturnType<typeof fixture>) {
  await vi.waitFor(() => expect(f.calls).toContain('emloop_invoke_main'));
}
