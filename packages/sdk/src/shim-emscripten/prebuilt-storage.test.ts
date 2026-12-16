import { webcrypto } from 'node:crypto';

import { packImportedSave } from '@ogm/contracts/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createExternalStorage, type ExternalMemfs } from '../external/storage.js';
import { makeMemfs, storageConfig } from '../external/storage/test-fixture.js';
import { preparePrebuiltMemfs } from './prebuilt-storage.js';

const root = '/home/player';
const savePath = `${root}/profile.dat`;
type Stream = { path: string; flags?: string | number; position?: number };

function fixture() {
  const fs = Object.assign(makeMemfs(), {
    cwd: () => root,
    open(this: ExternalMemfs, path: string, flags: string | number): Stream {
      const absolute = path.startsWith('/') ? path : `${root}/${path}`;
      if (typeof flags === 'string' && flags.startsWith('w')) this.writeFile(absolute, new Uint8Array());
      return { path: absolute, flags, position: 0 };
    },
    write(this: ExternalMemfs, stream: Stream, bytes: Uint8Array, offset = 0, length = bytes.length) {
      let previous: Uint8Array;
      try {
        previous = this.readFile(stream.path);
      } catch {
        previous = new Uint8Array();
      }
      const position = stream.position ?? 0;
      const next = new Uint8Array(Math.max(previous.length, position + length));
      next.set(previous);
      next.set(bytes.subarray(offset, offset + length), position);
      this.writeFile(stream.path, next);
      stream.position = position + length;
      return length;
    },
    close(stream: Stream) {
      return stream.path;
    },
    rename(this: ExternalMemfs, from: string, to: string) {
      const source = from.startsWith('/') ? from : `${root}/${from}`;
      const target = to.startsWith('/') ? to : `${root}/${to}`;
      this.writeFile(target, this.readFile(source));
      this.unlink(source);
    },
  });
  const attached = vi.fn();
  const snapshot = vi.fn();
  const checkpoint = vi.fn();
  const onError = vi.fn();
  const storage = { attachMemfs: vi.fn() };
  const options = {
    storage,
    saveRoot: root,
    saveFiles: ['profile.dat'],
    onStorageAttached: attached,
    onSnapshot: snapshot,
    onCheckpoint: checkpoint,
    onError,
  };
  return { fs, attached, snapshot, checkpoint, onError, storage, options };
}

let cleanups: (() => void)[] = [];
function mount(...args: Parameters<typeof preparePrebuiltMemfs>) {
  const handle = preparePrebuiltMemfs(...args);
  cleanups.push(() => handle.dispose());
  return handle;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('restores actual shared storage before writing payloads and reporting attachment', async () => {
  const config = { saveSchemaVersion: 1, compatibility: storageConfig.compatibility, memfs: storageConfig.memfs };
  const storage = createExternalStorage(config);
  const data = await packImportedSave({
    saveSchemaVersion: config.saveSchemaVersion,
    compatibility: config.compatibility,
    files: [{ path: 'memfs/profile.dat', bytes: Uint8Array.of(4, 5) }],
  });
  await storage.restore({ saveSchemaVersion: 1, data });
  const { fs, checkpoint, snapshot } = fixture();
  const order: string[] = [];
  const writeFile = fs.writeFile;
  vi.spyOn(fs, 'writeFile').mockImplementation(function (path, bytes) {
    order.push(path);
    writeFile.call(fs, path, bytes);
  });
  mount(fs, [{ path: '/game/preload/game.love', bytes: Uint8Array.of(7) }], {
    storage,
    saveRoot: root,
    saveFiles: ['profile.dat'],
    onStorageAttached() {
      order.push('attached');
      expect([...fs.readFile(savePath)]).toEqual([4, 5]);
      expect([...fs.readFile('/game/preload/game.love')]).toEqual([7]);
    },
    onSnapshot: snapshot,
    onCheckpoint: checkpoint,
    onError: vi.fn(),
  });
  order.push('main');
  expect(order).toEqual([savePath, '/game/preload/game.love', 'attached', 'main']);
  await vi.advanceTimersByTimeAsync(1000);
  expect(snapshot).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
  storage.dispose();
});

it('writes payloads without a save backend and rejects symlinks or non-directory parents', () => {
  const { fs } = fixture();
  mount(fs, [{ path: '/game/preload/game.love', bytes: Uint8Array.of(9) }]);
  expect([...fs.readFile('/game/preload/game.love')]).toEqual([9]);
  fs.symlink('/game/linked');
  expect(() => preparePrebuiltMemfs(fs, [{ path: '/game/linked/file', bytes: Uint8Array.of(1) }])).toThrow();
  expect(() => preparePrebuiltMemfs(fs, [{ path: '/game/linked', bytes: Uint8Array.of(1) }])).toThrow();
  fs.writeFile('/game/regular', Uint8Array.of(1));
  expect(() => preparePrebuiltMemfs(fs, [{ path: '/game/regular/file', bytes: Uint8Array.of(1) }])).toThrow();
  expect(() => preparePrebuiltMemfs(fs, [{ path: '/game/../escape', bytes: Uint8Array.of(1) }])).toThrow();
});

it('rejects missing write or close before attaching storage', () => {
  for (const method of ['write', 'close'] as const) {
    const { fs, options, storage } = fixture();
    Reflect.deleteProperty(fs, method);
    expect(() => preparePrebuiltMemfs(fs, [], options)).toThrow(/write|close/iu);
    expect(storage.attachMemfs).not.toHaveBeenCalled();
  }
});

it('snapshots before checkpointing, 500 ms after a completed write', async () => {
  const { fs, options, attached, snapshot, checkpoint } = fixture();
  const order: string[] = [];
  snapshot.mockImplementation(() => order.push('snapshot'));
  checkpoint.mockImplementation(() => order.push('checkpoint'));
  mount(fs, [], options);
  expect(attached).toHaveBeenCalledOnce();
  const stream = fs.open(savePath, 'w');
  expect(fs.write(stream, Uint8Array.of(1))).toBe(1);
  await vi.advanceTimersByTimeAsync(400);
  expect(fs.close(stream)).toBe(savePath);
  await vi.advanceTimersByTimeAsync(499);
  expect(order).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(order).toEqual(['snapshot', 'checkpoint']);
});

it('never promotes a partial write after one second, hidden or pagehide', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  const snapshots: number[][] = [[99]];
  fs.writeFile(savePath, Uint8Array.of(99));
  snapshot.mockImplementation(() => snapshots.push([...fs.readFile(savePath)]));
  mount(fs, [], options);
  const stream = fs.open(savePath, 'w');
  fs.write(stream, Uint8Array.of(1));
  await vi.advanceTimersByTimeAsync(1100);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  expect(snapshots).toEqual([[99]]);
  expect(checkpoint).not.toHaveBeenCalled();
  fs.write(stream, Uint8Array.of(2));
  fs.close(stream);
  await vi.advanceTimersByTimeAsync(500);
  expect(snapshots).toEqual([[99], [1, 2]]);
  expect(checkpoint).toHaveBeenCalledOnce();
});

it('waits for every declared writable stream, even if another file is complete', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  options.saveFiles.push('other.dat');
  const handle = mount(fs, [], options);
  const first = fs.open(savePath, 'w');
  const second = fs.open(`${root}/other.dat`, 'w');
  fs.write(first, Uint8Array.of(1));
  fs.write(second, Uint8Array.of(2));
  fs.close(first);
  handle.beforeCapture();
  await vi.advanceTimersByTimeAsync(1200);
  window.dispatchEvent(new Event('pagehide'));
  expect(snapshot).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
  fs.close(second);
  handle.beforeCapture();
  expect(snapshot).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).not.toHaveBeenCalled();
});

it.each([1, 2, 577])('treats numeric writable open flags %s as a save change even without a write', async (flags) => {
  const { fs, options, snapshot, checkpoint } = fixture();
  mount(fs, [], options);
  const stream = fs.open(savePath, flags);
  await vi.advanceTimersByTimeAsync(1000);
  expect(snapshot).not.toHaveBeenCalled();
  fs.close(stream);
  await vi.advanceTimersByTimeAsync(500);
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).toHaveBeenCalledOnce();
});

it('captures an immediately completed save without emitting a duplicate checkpoint', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  const handle = mount(fs, [], options);
  const stream = fs.open(savePath, 'w');
  fs.write(stream, Uint8Array.of(7));
  fs.close(stream);
  handle.beforeCapture();
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).not.toHaveBeenCalled();
});

it('does not recursively checkpoint when snapshot reads open and close the file', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  const readFile = fs.readFile;
  fs.readFile = function (path) {
    const reader = this.open(path, 'r');
    try {
      return readFile.call(this, path);
    } finally {
      this.close(reader);
    }
  };
  snapshot.mockImplementation(() => fs.readFile(savePath));
  mount(fs, [], options);
  const stream = fs.open(savePath, 'w');
  fs.write(stream, Uint8Array.of(1));
  fs.close(stream);
  await vi.advanceTimersByTimeAsync(2000);
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).toHaveBeenCalledOnce();
});

it('snapshots continuously completed writes within 900 ms', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  mount(fs, [], options);
  for (const value of [1, 2, 3]) {
    const stream = fs.open(savePath, 'w');
    fs.write(stream, Uint8Array.of(value));
    fs.close(stream);
    await vi.advanceTimersByTimeAsync(300);
  }
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).toHaveBeenCalledOnce();
  expect([...fs.readFile(savePath)]).toEqual([3]);
});

it('captures atomic replacement, rename-away and deletion without tracking unrelated files', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  mount(fs, [], options);
  const temporary = fs.open(`${root}/temporary.dat`, 'w');
  fs.write(temporary, Uint8Array.of(7));
  fs.close(temporary);
  await vi.advanceTimersByTimeAsync(600);
  expect(checkpoint).not.toHaveBeenCalled();
  fs.rename('temporary.dat', 'profile.dat');
  await vi.advanceTimersByTimeAsync(500);
  expect(snapshot).toHaveBeenCalledTimes(1);
  fs.rename('profile.dat', 'temporary.dat');
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).toHaveBeenCalledTimes(2);
  fs.rename('temporary.dat', 'profile.dat');
  fs.unlink(savePath);
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).toHaveBeenCalledTimes(3);
});

it('defers an atomic rename into a save path until its writable stream closes', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  mount(fs, [], options);
  const stream = fs.open(`${root}/temporary.dat`, 'w');
  fs.write(stream, Uint8Array.of(1));
  fs.rename('temporary.dat', 'profile.dat');
  await vi.advanceTimersByTimeAsync(1000);
  expect(snapshot).not.toHaveBeenCalled();
  fs.close(stream);
  await vi.advanceTimersByTimeAsync(500);
  expect(snapshot).toHaveBeenCalledOnce();
  expect(checkpoint).toHaveBeenCalledOnce();
});

it('tracks writes without an open hook and recognizes writable closes without writes', async () => {
  const { fs, options, checkpoint } = fixture();
  Reflect.deleteProperty(fs, 'open');
  mount(fs, [], options);
  const stream = { path: savePath, flags: 1 };
  fs.write(stream, Uint8Array.of(1));
  await vi.advanceTimersByTimeAsync(1000);
  expect(checkpoint).not.toHaveBeenCalled();
  fs.close(stream);
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).toHaveBeenCalledOnce();
  fs.close({ path: savePath, flags: 2 });
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).toHaveBeenCalledTimes(2);
});

it('keeps snapshot failures retryable and forwards timer failures to onError', async () => {
  const { fs, options, snapshot, checkpoint, onError } = fixture();
  const handle = mount(fs, [], options);
  const error = new Error('snapshot failed');
  const first = fs.open(savePath, 'w');
  fs.close(first);
  snapshot.mockImplementationOnce(() => {
    throw error;
  });
  expect(() => handle.beforeCapture()).toThrow(error);
  expect(onError).not.toHaveBeenCalled();
  handle.beforeCapture();
  expect(snapshot).toHaveBeenCalledTimes(2);
  const second = fs.open(savePath, 'w');
  fs.close(second);
  snapshot.mockImplementationOnce(() => {
    throw error;
  });
  await vi.advanceTimersByTimeAsync(500);
  expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  expect(checkpoint).not.toHaveBeenCalled();
  handle.beforeCapture();
  expect(snapshot).toHaveBeenCalledTimes(4);
});

it('keeps a failed checkpoint request retryable after its snapshot succeeds', async () => {
  const { fs, options, snapshot, checkpoint, onError } = fixture();
  const handle = mount(fs, [], options);
  const error = new Error('checkpoint failed');
  checkpoint.mockImplementationOnce(() => {
    throw error;
  });
  fs.close(fs.open(savePath, 'w'));
  await vi.advanceTimersByTimeAsync(500);
  expect(onError).toHaveBeenCalledExactlyOnceWith(error);
  expect(snapshot).toHaveBeenCalledOnce();
  handle.beforeCapture();
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(checkpoint).toHaveBeenCalledOnce();
});

it('flushes completed changes before an earlier pagehide disposal listener runs', () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  let dispose = () => {};
  const teardown = () => dispose();
  window.addEventListener('pagehide', teardown);
  try {
    const handle = mount(fs, [], options);
    dispose = handle.dispose;
    const stream = fs.open(savePath, 'w');
    fs.write(stream, Uint8Array.of(1));
    fs.close(stream);
    window.dispatchEvent(new Event('pagehide'));
    expect(snapshot).toHaveBeenCalledOnce();
    expect(checkpoint).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener('pagehide', teardown);
  }
});

it('restores FS methods and cancels pending callbacks on disposal', async () => {
  const { fs, options, snapshot, checkpoint } = fixture();
  const original = { open: fs.open, write: fs.write, close: fs.close, rename: fs.rename, unlink: fs.unlink };
  const handle = mount(fs, [], options);
  const stream = fs.open(savePath, 'w');
  fs.write(stream, Uint8Array.of(1));
  fs.close(stream);
  handle.dispose();
  handle.dispose();
  expect(fs.open).toBe(original.open);
  expect(fs.write).toBe(original.write);
  expect(fs.close).toBe(original.close);
  expect(fs.rename).toBe(original.rename);
  expect(fs.unlink).toBe(original.unlink);
  window.dispatchEvent(new Event('pagehide'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(snapshot).not.toHaveBeenCalled();
  expect(checkpoint).not.toHaveBeenCalled();
});

it('preserves the FS receiver and does not checkpoint failed writes', async () => {
  const { fs, options, checkpoint } = fixture();
  const failure = new Error('write failed');
  fs.write = function () {
    throw failure;
  };
  const first = mount(fs, [], options);
  expect(() => fs.write({ path: savePath }, Uint8Array.of(1))).toThrow(failure);
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).not.toHaveBeenCalled();
  const other = fixture().fs;
  first.dispose();
  fs.write = function (stream, bytes) {
    this.writeFile(stream.path, bytes);
    return bytes.length;
  };
  mount(fs, [], options);
  expect(fs.write.call(other, { path: savePath }, Uint8Array.of(3))).toBe(1);
  expect([...other.readFile(savePath)]).toEqual([3]);
  await vi.advanceTimersByTimeAsync(500);
  expect(checkpoint).not.toHaveBeenCalled();
});
