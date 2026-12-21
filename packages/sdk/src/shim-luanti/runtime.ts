import type { PauseSource } from '../shim-core/pausable-timeout.js';
import { createLuantiCapture } from './capture.js';
import { createLuantiOperations, type Pending } from './operations.js';
import { missingLuantiFeatures, type LuantiFeatures } from './features.js';

type Native = (...args: (number | string)[]) => void;

const identifier = /^[a-zA-Z0-9_-]{1,80}$/u;

/** The pinned port exposes these on its classic-script globals, not all on Module. */
export interface LuantiMemory {
  cwrap(name: string, returnType: null, argumentTypes: string[]): Native;
  malloc(size: number): number;
  free(pointer: number): void;
  heapU8(): Uint8Array;
  heapU32(): Uint32Array;
}

export interface LuantiConfig {
  gameId: string;
  gameRevision: string;
  engineRevision: string;
  worldName: string;
  maxWorldBytes: number;
  timeoutMs: number;
}

export interface LuantiPack {
  name: string;
  bytes: Uint8Array;
}

export interface LuantiSave {
  format: 1;
  gameId: string;
  gameRevision: string;
  engineRevision: string;
  worldName: string;
  bytes: Uint8Array;
}

/** The caller must await the callback while holding a native, flushed simulation pause. */
export type WithQuiescentWorld = <T>(capture: () => Promise<T>) => Promise<T>;

export interface LuantiCallbacks {
  emloop_fs_ready(persistent: number): void;
  emloop_fs_failed(message: string): void;
  emloop_pack_progress(name: string, fraction: number): void;
  emloop_pack_installed(name: string, success?: number): void;
  emloop_upload_world_checked(id: number, name: string | null, exists: number, error: string | null): void;
  emloop_upload_world_done(id: number, error: string | null): void;
  emloop_world_zip_chunk(id: number, pointer: number, length: number): void;
  emloop_world_zip_done(id: number, error: string | null): void;
  irrlicht_first_frame(): void;
  emloop_exited(status: number): void;
}

export interface LuantiLaunchOptions {
  signal?: AbortSignal;
  pause?: PauseSource;
}

export interface LuantiCaptureOptions {
  signal?: AbortSignal;
  /** Called before releasing quiescence if native work may still be running. */
  onUnsafe?(error: unknown): void;
}

export interface LuantiAdapter {
  readonly callbacks: LuantiCallbacks;
  launch(
    memory: LuantiMemory,
    features: LuantiFeatures,
    packs: LuantiPack[],
    save?: LuantiSave,
    options?: LuantiLaunchOptions,
  ): Promise<void>;
  capture(withQuiescentWorld: WithQuiescentWorld, options?: LuantiCaptureOptions): Promise<LuantiSave>;
  /** End the session and export after the engine shuts down its single-player server. */
  exitAndCapture(): Promise<LuantiSave>;
  requestExit(): void;
}

function checkedConfig(config: LuantiConfig): LuantiConfig {
  if (!identifier.test(config.gameId) || !identifier.test(config.worldName))
    throw new Error('Invalid game or world id');
  if (config.worldName === '__MACOSX') throw new Error('Luanti reserves that world name for archive metadata');
  if (!config.gameRevision.trim() || !config.engineRevision.trim())
    throw new Error('Game and engine revisions are required');
  if (!Number.isSafeInteger(config.maxWorldBytes) || config.maxWorldBytes < 1) throw new Error('Invalid save limit');
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1) throw new Error('Invalid runtime timeout');
  return { ...config };
}

export function createLuantiAdapter(input: LuantiConfig): LuantiAdapter {
  const config = checkedConfig(input);
  let state: 'new' | 'booting' | 'running' | 'exiting' | 'failed' | 'exited' = 'new';
  let memory: LuantiMemory | undefined;
  const operations = createLuantiOperations(config.timeoutMs, () => {
    state = 'failed';
  });
  const { finish, wait } = operations;
  let nextId = 1;
  let capturing = false;
  let argvPointers: number[] = [];
  let calls: Record<string, Native> = {};

  function allocBytes(bytes: Uint8Array): number {
    const m = memory!;
    const ptr = m.malloc(Math.max(1, bytes.byteLength));
    if (!Number.isSafeInteger(ptr) || ptr <= 0) throw new Error('Luanti allocation failed');
    try {
      const heap = m.heapU8();
      if (ptr + bytes.byteLength > heap.byteLength) throw new Error('Luanti allocation exceeds memory');
      heap.set(bytes, ptr);
      return ptr;
    } catch (error) {
      m.free(ptr);
      throw error;
    }
  }

  function transfer(bytes: Uint8Array, invoke: (pointer: number) => void): void {
    const pointer = allocBytes(bytes);
    try {
      // The port takes ownership and frees this allocation on its worker.
      invoke(pointer);
    } catch (error) {
      memory!.free(pointer);
      throw error;
    }
  }

  function releaseArgv(): void {
    for (const pointer of argvPointers) memory!.free(pointer);
    argvPointers = [];
  }

  function invokeMain(): void {
    const args = ['./luanti', '--go', '--gameid', config.gameId, '--world', `/luanti/worlds/${config.worldName}`];
    const m = memory!;
    try {
      const pointers = args.map((arg) => {
        const encoded = new TextEncoder().encode(`${arg}\0`);
        const pointer = allocBytes(encoded);
        argvPointers.push(pointer);
        return pointer;
      });
      const argv = m.malloc((pointers.length + 1) * 4);
      if (!Number.isSafeInteger(argv) || argv <= 0) throw new Error('Luanti argv allocation failed');
      argvPointers.push(argv);
      if (argv % 4 !== 0) throw new Error('Luanti argv allocation is not aligned');
      const heap = m.heapU32();
      if (argv / 4 + pointers.length >= heap.length) throw new Error('Luanti argv exceeds memory');
      heap.set([...pointers, 0], argv / 4);
      calls.invoke!(pointers.length, argv);
    } catch (error) {
      releaseArgv();
      throw error;
    }
  }

  const hasExited = (): boolean => state === 'exited';

  function saveResult(bytes: Uint8Array): LuantiSave {
    const { gameId, gameRevision, engineRevision, worldName } = config;
    return { format: 1, gameId, gameRevision, engineRevision, worldName, bytes };
  }

  function pendingZip(id: number): Pending | undefined {
    if (
      operations.pending?.key === id &&
      (operations.pending.kind === 'zip' || operations.pending.kind === 'exit-zip') &&
      !operations.pending.archiveDone
    )
      return operations.pending;
    return undefined;
  }

  function completeZip(zip: Pending, error: Error | undefined, bytes?: Uint8Array): void {
    if (zip.kind === 'zip') return finish('zip', zip.key, error, bytes);
    // main2() returned before export; wait for the port's final exit status as well.
    zip.archiveDone = true;
    delete zip.chunks;
    if (error) zip.failure = error;
    if (bytes) zip.archive = bytes;
  }

  const callbacks: LuantiCallbacks = {
    emloop_fs_ready: (persistent) =>
      finish('fs', undefined, persistent === 0 ? undefined : new Error('Luanti did not use memory storage')),
    emloop_fs_failed: (message) => finish('fs', undefined, new Error(`Luanti storage failed: ${message}`)),
    emloop_pack_progress: () => {},
    emloop_pack_installed: (name, success) =>
      finish(
        'pack',
        name,
        success === 1 ? undefined : new Error(`Luanti pack ${name} failed or lacks the status patch`),
      ),
    emloop_upload_world_checked: (id, name, exists, error) => {
      if (!operations.pending || operations.pending.kind !== 'check' || operations.pending.key !== id) {
        // The port retains a successful check until it is installed or discarded.
        if (!error && state !== 'exited') calls.discard?.(id);
        return;
      }
      finish('check', id, error ? new Error(`Luanti world check failed: ${error}`) : undefined, { name, exists });
    },
    emloop_upload_world_done: (id, error) =>
      finish('install', id, error ? new Error(`Luanti world restore failed: ${error}`) : undefined),
    emloop_world_zip_chunk: (id, pointer, length) => {
      const zip = pendingZip(id);
      if (!zip || zip.failure) return;
      const heap = memory!.heapU8();
      if (
        !Number.isSafeInteger(pointer) ||
        !Number.isSafeInteger(length) ||
        pointer < 0 ||
        length < 0 ||
        pointer + length > heap.length
      ) {
        zip.failure = new Error('Invalid Luanti world chunk');
        delete zip.chunks;
        return;
      }
      if (!length) return;
      const size = (zip.size ?? 0) + length;
      if (size > config.maxWorldBytes) {
        zip.failure = new Error('Luanti world exceeds the save limit');
        delete zip.chunks;
        return;
      }
      try {
        (zip.chunks ??= []).push(heap.slice(pointer, pointer + length));
        zip.size = size;
      } catch (error) {
        zip.failure = error instanceof Error ? error : new Error(String(error));
        delete zip.chunks;
      }
    },
    emloop_world_zip_done: (id, error) => {
      const zip = pendingZip(id);
      if (!zip) return;
      if (zip.failure) return completeZip(zip, zip.failure);
      if (error) return completeZip(zip, new Error(`Luanti world export failed: ${error}`));
      if (!zip.size) return completeZip(zip, new Error('Luanti world export was empty'));
      if (zip.chunks?.length === 1) return completeZip(zip, undefined, zip.chunks[0]);
      try {
        const bytes = new Uint8Array(zip.size);
        let offset = 0;
        for (const chunk of zip.chunks ?? []) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        completeZip(zip, undefined, bytes);
      } catch (cause) {
        completeZip(zip, cause instanceof Error ? cause : new Error(String(cause)));
      }
    },
    irrlicht_first_frame: () => finish('frame', undefined),
    emloop_exited: (status) => {
      state = 'exited';
      if (status === 0 && operations.pending?.kind === 'exit-zip') {
        const error =
          operations.pending.failure ??
          (operations.pending.archive ? undefined : new Error('Luanti exited without an archive'));
        finish('exit-zip', operations.pending.key, error, operations.pending.archive);
      } else if (operations.pending) {
        finish(operations.pending.kind, operations.pending.key, new Error(`Luanti exited (${status})`));
      }
      releaseArgv();
    },
  };

  return {
    callbacks,
    async launch(m, features, packs, save, options) {
      if (state !== 'new') throw new Error('A Luanti adapter can launch only once');
      const missing = missingLuantiFeatures(features);
      if (missing.length) throw new Error(`Luanti requires: ${missing.join(', ')}`);
      if (!packs.length || packs.some((p) => !identifier.test(p.name) || !p.bytes.length)) {
        throw new Error('Luanti requires named, nonempty packs');
      }
      if (new Set(packs.map((p) => p.name)).size !== packs.length) throw new Error('Duplicate Luanti pack name');
      if (
        save &&
        (save.format !== 1 ||
          save.gameId !== config.gameId ||
          save.gameRevision !== config.gameRevision ||
          save.engineRevision !== config.engineRevision ||
          save.worldName !== config.worldName ||
          !save.bytes.length ||
          save.bytes.length > config.maxWorldBytes)
      )
        throw new Error('Luanti save is incompatible or exceeds the save limit');
      // Callers retain their objects; take ownership of bytes before asynchronous startup.
      const launchPacks = packs.map(({ name, bytes }) => ({ name, bytes: bytes.slice() }));
      const launchSave = save ? { ...save, bytes: save.bytes.slice() } : undefined;
      state = 'booting';
      memory = m;
      try {
        calls = {
          fs: m.cwrap('emloop_init_fs', null, ['number']),
          pack: m.cwrap('emloop_install_pack', null, ['string', 'number', 'number']),
          check: m.cwrap('emloop_upload_world_check', null, ['number', 'number', 'number']),
          install: m.cwrap('emloop_upload_world_install', null, ['number', 'number']),
          discard: m.cwrap('emloop_upload_world_discard', null, ['number']),
          invoke: m.cwrap('emloop_invoke_main', null, ['number', 'number']),
          zip: m.cwrap('emloop_zip_world', null, ['number', 'string']),
          exit: m.cwrap('emloop_request_exit', null, []),
        };
        await wait('fs', undefined, () => calls.fs!(0), options);
        for (const pack of launchPacks) {
          await wait(
            'pack',
            pack.name,
            () => transfer(pack.bytes, (ptr) => calls.pack!(pack.name, ptr, pack.bytes.length)),
            options,
          );
          pack.bytes = new Uint8Array();
        }
        if (launchSave) {
          const id = nextId++;
          const checked = await wait<{ name: string | null; exists: number }>(
            'check',
            id,
            () => transfer(launchSave.bytes, (ptr) => calls.check!(id, ptr, launchSave.bytes.length)),
            options,
          );
          if (options?.signal?.aborted) throw options.signal.reason;
          if (checked.exists || checked.name !== config.worldName) {
            calls.discard!(id);
            throw new Error('Luanti world name does not match or already exists');
          }
          await wait('install', id, () => calls.install!(id, 0), options);
        }
        await wait('frame', undefined, invokeMain, options);
        if (hasExited()) throw new Error('Luanti exited before startup completed');
        state = 'running';
      } catch (error) {
        if (!hasExited()) state = 'failed';
        throw error;
      }
    },
    capture: createLuantiCapture({
      available: () => state === 'running' && !capturing,
      running: () => state === 'running',
      failed: () => state === 'failed',
      markFailed: () => {
        state = 'failed';
      },
      setCapturing: (value) => {
        capturing = value;
      },
      nextId: () => nextId++,
      zip: (id) => calls.zip!(id, config.worldName),
      saveResult,
      operations,
    }),
    async exitAndCapture() {
      if (state !== 'running' || capturing) throw new Error('Luanti is not available for exit and capture');
      const exitAndZip = memory!.cwrap('emloop_request_exit_and_zip_world', null, ['number', 'string']);
      const id = nextId++;
      state = 'exiting';
      try {
        return saveResult(await wait<Uint8Array>('exit-zip', id, () => exitAndZip(id, config.worldName)));
      } catch (error) {
        if (!hasExited()) state = 'failed';
        throw error;
      }
    },
    requestExit() {
      if (state !== 'running' || capturing) throw new Error('Luanti is not available to exit');
      state = 'exiting';
      try {
        calls.exit!();
      } catch (error) {
        if (!hasExited()) state = 'failed';
        throw error;
      }
    },
  };
}
