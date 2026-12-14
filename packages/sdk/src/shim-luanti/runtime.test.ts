import { gameManifestSchema } from '@ogm/contracts/game';
import { describe, expect, it, vi } from 'vitest';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import {
  createLuantiAdapter,
  detectLuantiFeatures,
  loadLuantiRuntime,
  luantiManifestFields,
  missingLuantiFeatures,
  type LuantiAdapter,
  type LuantiMemory,
  type LuantiSave,
} from './index.js';

const features = {
  crossOriginIsolated: true,
  sharedArrayBuffer: true,
  jspi: true,
  offscreenCanvas: true,
  webgl2: true,
};
const config = {
  gameId: 'mineclonia',
  gameRevision: 'game-rev',
  engineRevision: 'engine-rev',
  worldName: 'world',
  maxWorldBytes: 10,
  timeoutMs: 100,
};
const packs = [
  { name: 'base', bytes: new Uint8Array([1, 2]) },
  { name: 'game', bytes: new Uint8Array([3]) },
];
const save: LuantiSave = { format: 1, ...config, bytes: new Uint8Array([4, 5]) };

function runtime(
  adapter: LuantiAdapter,
  options: {
    packSuccess?: number | null;
    worldName?: string;
    exists?: number;
    zip?: number[];
    exitBeforeFrame?: boolean;
    exitThrows?: boolean;
    deferCheck?: boolean;
    deferFs?: boolean;
    zipChunks?: number[][];
    deferZip?: boolean;
    exitSaveStatus?: number;
    deferExitSave?: boolean;
    zipError?: string;
  } = {},
) {
  const buffer = new ArrayBuffer(8192);
  const heap = new Uint8Array(buffer);
  const heap32 = new Uint32Array(buffer);
  const calls: { name: string; args: (string | number)[] }[] = [];
  let nextPointer = 128;
  const memory: LuantiMemory = {
    heapU8: () => heap,
    heapU32: () => heap32,
    malloc: (size) => {
      const pointer = nextPointer;
      nextPointer += Math.ceil(size / 4) * 4;
      return pointer;
    },
    free: vi.fn(),
    cwrap:
      (name) =>
      (...args) => {
        calls.push({ name, args });
        if (name === 'emloop_request_exit' && options.exitThrows) throw new Error('exit failed');
        queueMicrotask(() => {
          const cb = adapter.callbacks;
          if (name === 'emloop_init_fs' && !options.deferFs) cb.emloop_fs_ready(0);
          if (name === 'emloop_install_pack') {
            cb.emloop_pack_progress(args[0] as string, 0.5);
            cb.emloop_pack_installed(
              args[0] as string,
              options.packSuccess === null ? undefined : (options.packSuccess ?? 1),
            );
          }
          if (name === 'emloop_upload_world_check' && !options.deferCheck)
            cb.emloop_upload_world_checked(args[0] as number, options.worldName ?? 'world', options.exists ?? 0, null);
          if (name === 'emloop_upload_world_install') cb.emloop_upload_world_done(args[0] as number, null);
          if (name === 'emloop_invoke_main') {
            if (options.exitBeforeFrame) cb.emloop_exited(1);
            else cb.irrlicht_first_frame();
          }
          const exitSave = name === 'emloop_request_exit_and_zip_world';
          if (name === 'emloop_zip_world' || exitSave) {
            const chunks = options.zipChunks ?? [options.zip ?? [8, 9]];
            for (const bytes of chunks) {
              heap.set(bytes, 16);
              cb.emloop_world_zip_chunk(args[0] as number, 16, bytes.length);
              heap.fill(0, 16, 16 + bytes.length);
            }
            if (!options.deferZip) cb.emloop_world_zip_done(args[0] as number, options.zipError ?? null);
            if (exitSave && !options.deferExitSave) cb.emloop_exited(options.exitSaveStatus ?? 0);
          }
        });
      },
  };
  return { memory, calls, heap, heap32 };
}

function launchCalls(calls: { name: string }[]) {
  return calls.map((call) => call.name);
}

describe('Luanti adapter', () => {
  it('preserves pinned runtime requirements when the host parses a game manifest', () => {
    const { manifest } = createCounterGame().module;
    const parsed = gameManifestSchema.parse({ ...manifest, ...luantiManifestFields });
    expect(parsed.wasmRuntime).toEqual({ family: 'emscripten', threads: true, webgl2: true });
    expect(parsed.luantiRuntime).toEqual({ jspi: true, offscreenCanvas: true, initialMemoryBytes: 2_013_265_920 });
  });

  it('detects browser features and refuses to load an unsupported runtime', () => {
    const scope = {
      crossOriginIsolated: true,
      SharedArrayBuffer: class {},
      WebAssembly: { Suspending: class {} },
      OffscreenCanvas: class {},
      WebGL2RenderingContext: class {},
    } as unknown as typeof globalThis;
    expect(detectLuantiFeatures(scope)).toEqual(features);
    const unavailable = detectLuantiFeatures({
      ...scope,
      crossOriginIsolated: false,
      WebAssembly: {},
    } as typeof globalThis);
    expect(missingLuantiFeatures(unavailable)).toEqual(['crossOriginIsolated', 'jspi']);
    const load = vi.fn(() => 'loaded');
    expect(() => loadLuantiRuntime(unavailable, load)).toThrow('crossOriginIsolated, jspi');
    expect(load).not.toHaveBeenCalled();
    expect(loadLuantiRuntime(features, load)).toBe('loaded');
  });

  it('fails closed when any required capability is absent, including omitted fields', async () => {
    expect(missingLuantiFeatures({} as typeof features)).toEqual([
      'crossOriginIsolated',
      'sharedArrayBuffer',
      'jspi',
      'offscreenCanvas',
      'webgl2',
    ]);
    const adapter = createLuantiAdapter(config);
    const { memory, calls } = runtime(adapter);
    await expect(adapter.launch(memory, { ...features, jspi: false }, packs)).rejects.toThrow('jspi');
    expect(calls).toEqual([]);
  });

  it.each(['mineclonia', 'voxelibre'])(
    'installs packs and restores the %s world before invoking main',
    async (gameId) => {
      const adapter = createLuantiAdapter({ ...config, gameId });
      const fixture = runtime(adapter);
      await adapter.launch(fixture.memory, features, packs, { ...save, gameId });
      expect(launchCalls(fixture.calls)).toEqual([
        'emloop_init_fs',
        'emloop_install_pack',
        'emloop_install_pack',
        'emloop_upload_world_check',
        'emloop_upload_world_install',
        'emloop_invoke_main',
      ]);
      expect(fixture.calls[0]!.args).toEqual([0]);
      expect(fixture.calls[4]!.args[1]).toBe(0);
      const invoke = fixture.calls[5]!.args;
      const argv = invoke[1] as number;
      const read = (pointer: number) =>
        new TextDecoder().decode(fixture.heap.slice(pointer, fixture.heap.indexOf(0, pointer)));
      expect(Array.from(fixture.heap32.slice(argv / 4, argv / 4 + (invoke[0] as number))).map(read)).toEqual([
        './luanti',
        '--go',
        '--gameid',
        gameId,
        '--world',
        '/luanti/worlds/world',
      ]);
      adapter.requestExit();
      expect(fixture.calls.at(-1)!.name).toBe('emloop_request_exit');
    },
  );

  it('captures launch inputs before asynchronous initialization', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { deferFs: true });
    const inputPacks = packs.map((pack) => ({ name: pack.name, bytes: pack.bytes.slice() }));
    const inputSave = { ...save, bytes: save.bytes.slice() };
    const launching = adapter.launch(fixture.memory, features, inputPacks, inputSave);
    inputPacks[0]!.name = 'changed';
    inputPacks[0]!.bytes.fill(7);
    inputSave.gameRevision = 'changed';
    inputSave.bytes.fill(9);
    inputSave.bytes = new Uint8Array(100);
    adapter.callbacks.emloop_fs_ready(0);
    await launching;
    const packCall = fixture.calls.find((call) => call.name === 'emloop_install_pack')!;
    const saveCall = fixture.calls.find((call) => call.name === 'emloop_upload_world_check')!;
    expect(packCall.args[0]).toBe('base');
    expect([...fixture.heap.slice(packCall.args[1] as number, (packCall.args[1] as number) + 2)]).toEqual([1, 2]);
    expect([...fixture.heap.slice(saveCall.args[1] as number, (saveCall.args[1] as number) + 2)]).toEqual([4, 5]);
    expect(saveCall.args[2]).toBe(2);
  });

  it.each([0, null])('rejects a failed or unpatched pack callback (%s)', async (packSuccess) => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { packSuccess });
    await expect(adapter.launch(fixture.memory, features, packs)).rejects.toThrow('failed or lacks the status patch');
    expect(launchCalls(fixture.calls)).not.toContain('emloop_invoke_main');
  });

  it('refuses an incompatible save before touching the runtime', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await expect(adapter.launch(fixture.memory, features, packs, { ...save, gameRevision: 'newer' })).rejects.toThrow(
      'incompatible',
    );
    expect(fixture.calls).toEqual([]);
  });

  it('rejects a world name that the native importer treats as archive metadata', () => {
    expect(() => createLuantiAdapter({ ...config, worldName: '__MACOSX' })).toThrow('archive metadata');
  });

  it.each([{ worldName: 'different' }, { exists: 1 }])(
    'discards an unexpected or existing world (%j)',
    async (options) => {
      const adapter = createLuantiAdapter(config);
      const fixture = runtime(adapter, options);
      await expect(adapter.launch(fixture.memory, features, packs, save)).rejects.toThrow('world name');
      expect(launchCalls(fixture.calls)).toContain('emloop_upload_world_discard');
      expect(launchCalls(fixture.calls)).not.toContain('emloop_upload_world_install');
    },
  );

  it('discards a world check that succeeds after startup timed out', async () => {
    const adapter = createLuantiAdapter({ ...config, timeoutMs: 20 });
    const fixture = runtime(adapter, { deferCheck: true });
    await expect(adapter.launch(fixture.memory, features, packs, save)).rejects.toThrow('check timed out');
    const check = fixture.calls.find((call) => call.name === 'emloop_upload_world_check')!;
    adapter.callbacks.emloop_upload_world_checked(check.args[0] as number, 'world', 0, null);
    expect(fixture.calls.at(-1)).toEqual({ name: 'emloop_upload_world_discard', args: [check.args[0]] });
  });

  it('exports a version-bound save after the archive and clean shutdown are both reported', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { zipChunks: [[2], [3, 4]], deferExitSave: true });
    await adapter.launch(fixture.memory, features, packs);

    const reported = vi.fn();
    const saving = adapter.exitAndCapture().then(reported);
    await expect(adapter.exitAndCapture()).rejects.toThrow('not available');
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('not available');
    expect(reported).not.toHaveBeenCalled();
    expect(fixture.calls.at(-1)).toEqual({ name: 'emloop_request_exit_and_zip_world', args: [1, 'world'] });

    // Duplicate zip callbacks must not replace the completed native result.
    adapter.callbacks.emloop_world_zip_done(1, 'late error');
    adapter.callbacks.emloop_exited(0);
    await saving;
    expect(reported).toHaveBeenCalledWith({
      format: 1,
      gameId: config.gameId,
      gameRevision: config.gameRevision,
      engineRevision: config.engineRevision,
      worldName: config.worldName,
      bytes: new Uint8Array([2, 3, 4]),
    });
    expect(fixture.memory.free).toHaveBeenCalledWith(
      fixture.calls.find((call) => call.name === 'emloop_invoke_main')!.args[1],
    );
  });

  it.each([
    [{ exitSaveStatus: 1 }, 'Luanti exited (1)'],
    [{ deferZip: true }, 'without an archive'],
    [{ zipError: 'read failed' }, 'read failed'],
    [{ zip: Array<number>(11).fill(1) }, 'exceeds the save limit'],
  ] as const)('rejects an incomplete or unsuccessful exit save (%j)', async (options, message) => {
    const adapter = createLuantiAdapter(config);
    const { memory } = runtime(adapter, options);
    await adapter.launch(memory, features, packs);
    await expect(adapter.exitAndCapture()).rejects.toThrow(message);
    await expect(adapter.exitAndCapture()).rejects.toThrow('not available');
  });

  it('times out and refuses to reuse the port when confirmed exit never arrives', async () => {
    const adapter = createLuantiAdapter({ ...config, timeoutMs: 20 });
    const { memory } = runtime(adapter, { deferExitSave: true });
    await adapter.launch(memory, features, packs);
    await expect(adapter.exitAndCapture()).rejects.toThrow('exit-zip timed out');
    expect(() => adapter.requestExit()).toThrow('not available');
    adapter.callbacks.emloop_exited(0);
    await expect(adapter.exitAndCapture()).rejects.toThrow('not available');
  });

  it('copies zip chunks while the caller holds a quiescent world and preserves compatibility metadata', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    let paused = false;
    const result = await adapter.capture(async (capture) => {
      paused = true;
      const captured = await capture();
      expect(paused).toBe(true);
      paused = false;
      return captured;
    });
    expect(result).toEqual({
      format: 1,
      gameId: 'mineclonia',
      gameRevision: 'game-rev',
      engineRevision: 'engine-rev',
      worldName: 'world',
      bytes: new Uint8Array([8, 9]),
    });
  });

  it('preserves ordered multi-chunk output when the native heap is reused', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, {
      zipChunks: [
        [1, 2],
        [3, 4],
      ],
    });
    await adapter.launch(fixture.memory, features, packs);
    const result = await adapter.capture(async (capture) => capture());
    expect([...result.bytes]).toEqual([1, 2, 3, 4]);
  });

  it('rejects a size limit crossed only by a later chunk', async () => {
    const adapter = createLuantiAdapter({ ...config, maxWorldBytes: 3 });
    const fixture = runtime(adapter, {
      zipChunks: [
        [1, 2],
        [3, 4],
      ],
    });
    await adapter.launch(fixture.memory, features, packs);
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('exceeds the save limit');
  });

  it('rejects copy failures through the snapshot promise', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    vi.spyOn(fixture.heap, 'slice').mockImplementation(() => {
      throw new RangeError('allocation failed');
    });
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('allocation failed');
  });

  it('accepts a quiescence wrapper that returns a copy of the completed bytes', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    const result = await adapter.capture(async <T>(capture: () => Promise<T>): Promise<T> => {
      const bytes = await capture();
      return bytes instanceof Uint8Array ? (bytes.slice() as T) : bytes;
    });
    expect([...result.bytes]).toEqual([8, 9]);
  });

  it('rejects an oversize snapshot instead of truncating it', async () => {
    const adapter = createLuantiAdapter({ ...config, maxWorldBytes: 1 });
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('exceeds the save limit');
  });

  it('holds the snapshot operation open until an oversized archive finishes', async () => {
    const adapter = createLuantiAdapter({ ...config, maxWorldBytes: 1 });
    const fixture = runtime(adapter, { deferZip: true });
    await adapter.launch(fixture.memory, features, packs);
    let settled = false;
    const result = adapter
      .capture(async (capture) => capture())
      .finally(() => {
        settled = true;
      });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    const zip = fixture.calls.find((call) => call.name === 'emloop_zip_world')!;
    adapter.callbacks.emloop_world_zip_done(zip.args[0] as number, null);
    await expect(result).rejects.toThrow('exceeds the save limit');
  });

  it('invalidates the session if a wrapper abandons an active native capture', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { deferZip: true });
    await adapter.launch(fixture.memory, features, packs);
    await expect(
      adapter.capture(async (capture) => {
        void capture();
        throw new Error('aborted');
      }),
    ).rejects.toThrow('aborted');
    expect(() => adapter.requestExit()).toThrow('not available');
  });

  it('rejects a retained callback after its quiescence wrapper has finished', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    let retained: (() => Promise<unknown>) | undefined;
    await expect(
      adapter.capture(async (capture) => {
        retained = capture;
        return undefined as never;
      }),
    ).rejects.toThrow('not captured');
    await expect(retained!()).rejects.toThrow('Invalid Luanti snapshot request');
    expect(launchCalls(fixture.calls)).not.toContain('emloop_zip_world');
  });

  it('does not accept a quiescence wrapper that skips capture', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    await expect(adapter.capture(async () => new Uint8Array([1]) as never)).rejects.toThrow('not captured');
  });

  it('rejects snapshots and repeat exit requests while shutdown is pending', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter);
    await adapter.launch(fixture.memory, features, packs);
    adapter.requestExit();
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('not available');
    expect(() => adapter.requestExit()).toThrow('not available');
    expect(launchCalls(fixture.calls)).not.toContain('emloop_zip_world');
    adapter.callbacks.emloop_exited(0);
  });

  it('fails closed if the native exit request throws', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { exitThrows: true });
    await adapter.launch(fixture.memory, features, packs);
    expect(() => adapter.requestExit()).toThrow('exit failed');
    await expect(adapter.capture(async (capture) => capture())).rejects.toThrow('not available');
  });

  it('rejects startup when the engine exits before its first frame', async () => {
    const adapter = createLuantiAdapter(config);
    const fixture = runtime(adapter, { exitBeforeFrame: true });
    await expect(adapter.launch(fixture.memory, features, packs)).rejects.toThrow('exited');
    expect(fixture.memory.free).toHaveBeenCalled();
  });
});
