import type { ExternalMemfs, ExternalStorage } from '../external/storage.js';
import { isPortableRelativeFile, lstat as statOrMissing, parentDirectories } from '../external/storage/memfs.js';

type SaveOptions = {
  storage: Pick<ExternalStorage, 'attachMemfs'>;
  saveRoot: string;
  saveFiles: readonly string[];
  onStorageAttached(): void;
  onSnapshot(): void;
  onCheckpoint(): void;
  onError(error: unknown): void;
};

type Method = (...args: unknown[]) => unknown;
type StorageHandle = { beforeCapture(): void; dispose(): void };

function requireAbsolute(path: string): void {
  if (!path.startsWith('/') || !isPortableRelativeFile(path.slice(1))) throw new Error('Invalid prebuilt MEMFS path');
}

function savePaths(options: SaveOptions): Set<string> {
  requireAbsolute(options.saveRoot);
  const paths = new Set<string>();
  for (const file of options.saveFiles) {
    if (!isPortableRelativeFile(file)) throw new Error('Invalid prebuilt MEMFS save path');
    const path = `${options.saveRoot}/${file}`;
    if (paths.has(path)) throw new Error('Duplicate prebuilt MEMFS save path');
    paths.add(path);
  }
  return paths;
}

function writePayloads(fs: ExternalMemfs, payloads: readonly { path: string; bytes: Uint8Array }[]): void {
  for (const { path, bytes } of payloads) {
    for (const parent of parentDirectories(path)) {
      let stat = statOrMissing(fs, parent);
      if (!stat) {
        fs.mkdir(parent);
        stat = fs.lstat(parent);
      }
      if (!fs.isDir(stat.mode)) throw new Error(`Prebuilt payload has a non-directory or symlink parent: ${parent}`);
    }
    const target = statOrMissing(fs, path);
    if (target && !fs.isFile(target.mode)) throw new Error(`Prebuilt payload is not a regular file: ${path}`);
    fs.writeFile(path, bytes);
  }
}

function normalizedPath(fs: ExternalMemfs, value: unknown): string | undefined {
  if (typeof value !== 'string' || value.includes('\0')) return;
  let path = value;
  if (!path.startsWith('/')) {
    const cwd = Reflect.get(fs, 'cwd');
    if (typeof cwd !== 'function') return;
    try {
      const base: unknown = Reflect.apply(cwd, fs, []);
      if (typeof base !== 'string' || !base.startsWith('/')) return;
      path = `${base}/${path}`;
    } catch {
      return;
    }
  }
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `/${parts.join('/')}`;
}

function streamPath(fs: ExternalMemfs, stream: unknown): unknown {
  if (!stream || typeof stream !== 'object') return;
  try {
    const node = Reflect.get(stream, 'node');
    const getPath = Reflect.get(fs, 'getPath');
    if (node && typeof getPath === 'function') return Reflect.apply(getPath, fs, [node]);
    return Reflect.get(stream, 'path');
  } catch {
    return;
  }
}

function writableStream(stream: unknown, suppliedFlags: unknown, unknownIsWritable: boolean): boolean {
  try {
    if (stream && typeof stream === 'object') {
      const isWrite: unknown = Reflect.get(stream, 'isWrite');
      if (typeof isWrite === 'boolean') return isWrite;
      suppliedFlags ??= Reflect.get(stream, 'flags');
    }
    if (typeof suppliedFlags === 'number') return (suppliedFlags & 3) !== 0;
    if (typeof suppliedFlags === 'string') return /^[wa]/u.test(suppliedFlags) || suppliedFlags.includes('+');
  } catch {
    return unknownIsWritable;
  }
  return unknownIsWritable;
}

function installMethod(fs: ExternalMemfs, name: string, wrapper: (original: Method) => Method): () => void {
  const target = fs as unknown as Record<string, unknown>;
  const original = target[name];
  if (typeof original !== 'function') throw new Error(`Prebuilt MEMFS requires ${name}`);
  const previous = Object.getOwnPropertyDescriptor(target, name);
  const replacement = wrapper(original as Method);
  if (previous && !previous.configurable) {
    if (!('value' in previous) || !previous.writable) throw new Error(`Cannot observe prebuilt MEMFS ${name}`);
    Object.defineProperty(target, name, { value: replacement });
  } else {
    Object.defineProperty(target, name, {
      configurable: true,
      enumerable: previous?.enumerable ?? true,
      writable: true,
      value: replacement,
    });
  }
  return () => {
    if (target[name] !== replacement) return;
    if (previous) Object.defineProperty(target, name, previous);
    else Reflect.deleteProperty(target, name);
  };
}

class SaveObserver implements StorageHandle {
  private readonly restores: (() => void)[] = [];
  private readonly streams = new Map<unknown, string | undefined>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private revision = 0;
  private captured = 0;
  private snapshotting = false;
  private disposed = false;

  constructor(
    private readonly fs: ExternalMemfs,
    private readonly paths: Set<string>,
    private readonly options: SaveOptions,
  ) {
    try {
      for (const name of ['open', 'write', 'close', 'rename', 'unlink']) {
        if ((name === 'open' || name === 'rename') && typeof Reflect.get(fs, name) !== 'function') continue;
        this.restores.push(
          installMethod(fs, name, (original) => {
            const invoke = (receiver: unknown, args: unknown[]) => this.invoke(name, original, receiver, args);
            return function (this: unknown, ...args: unknown[]) {
              return invoke(this, args);
            };
          }),
        );
      }
      document.addEventListener('visibilitychange', this.onVisibility);
      // The external session disposes on pagehide, so capture saves before its listener runs.
      window.addEventListener('pagehide', this.onPageHide, true);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private matches(path: string | undefined): boolean {
    if (path === undefined) return true;
    for (const save of this.paths) if (save === path || save.startsWith(`${path}/`)) return true;
    return false;
  }

  private hasOpenSave(): boolean {
    for (const path of this.streams.values()) if (this.matches(path)) return true;
    return false;
  }

  private moveStreams(from: string | undefined, to: string | undefined): void {
    for (const [stream, path] of this.streams) {
      if (path === undefined) continue;
      if (from === undefined || to === undefined) this.streams.set(stream, undefined);
      else if (path === from || path.startsWith(`${from}/`))
        this.streams.set(stream, `${to}${path.slice(from.length)}`);
    }
  }

  private invoke(name: string, original: Method, receiver: unknown, args: unknown[]): unknown {
    if (receiver !== this.fs) return Reflect.apply(original, receiver, args);
    const stream = args[0];
    if (name === 'write' && !this.streams.has(stream)) {
      this.streams.set(stream, normalizedPath(this.fs, streamPath(this.fs, stream)));
    }
    const tracked = this.streams.has(stream);
    const closePath = tracked ? this.streams.get(stream) : normalizedPath(this.fs, streamPath(this.fs, stream));
    const writable = name === 'close' && (tracked || writableStream(stream, undefined, false));
    const from = name === 'rename' ? normalizedPath(this.fs, args[0]) : undefined;
    const to = name === 'rename' ? normalizedPath(this.fs, args[1]) : undefined;
    const result = Reflect.apply(original, receiver, args);
    if (name === 'open' && writableStream(result, args[1], true)) {
      this.streams.set(result, normalizedPath(this.fs, streamPath(this.fs, result) ?? args[0]));
    } else if (name === 'close' && writable) {
      this.streams.delete(stream);
      if (this.matches(closePath)) this.changed();
      else if (this.revision !== this.captured && !this.hasOpenSave() && this.timer === undefined) this.arm();
    } else if (name === 'rename') {
      this.moveStreams(from, to);
      if (this.matches(from) || this.matches(to)) this.changed();
    } else if (name === 'unlink' && this.matches(normalizedPath(this.fs, args[0]))) {
      this.changed();
    }
    return result;
  }

  private clearTimers(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (this.deadline !== undefined) clearTimeout(this.deadline);
    this.timer = undefined;
    this.deadline = undefined;
  }

  private arm(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 500);
    this.deadline ??= setTimeout(() => this.flush(), 900);
  }

  private changed(): void {
    this.revision += 1;
    this.arm();
  }

  private takeSnapshot(): void {
    const version = this.revision;
    this.snapshotting = true;
    try {
      this.options.onSnapshot();
      this.captured = version;
    } finally {
      this.snapshotting = false;
    }
    if (this.revision !== this.captured) this.arm();
  }

  beforeCapture(): void {
    if (this.disposed || this.snapshotting || this.revision === this.captured || this.hasOpenSave()) return;
    this.clearTimers();
    this.takeSnapshot();
  }

  private flush(force = false): void {
    this.clearTimers();
    if (this.disposed || this.snapshotting || this.hasOpenSave()) return;
    if (force && this.revision === this.captured) this.revision += 1;
    if (this.revision === this.captured) return;
    const previous = this.captured;
    try {
      this.takeSnapshot();
      this.options.onCheckpoint();
    } catch (error) {
      this.captured = previous;
      try {
        this.options.onError(error);
      } catch {
        // Error reporting must not hide or retry an incomplete save.
      }
    }
  }

  private readonly onVisibility = () => {
    if (document.visibilityState === 'hidden') this.flush(true);
  };
  private readonly onPageHide = () => this.flush(true);

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimers();
    this.streams.clear();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onPageHide, true);
    for (const restore of this.restores.reverse()) restore();
  }
}

/** Attach restored saves and preload payloads synchronously before upstream main starts. */
export function preparePrebuiltMemfs(
  fs: ExternalMemfs,
  payloads: readonly { path: string; bytes: Uint8Array }[],
  options?: SaveOptions,
): StorageHandle {
  const paths = options && savePaths(options);
  if (options && (typeof Reflect.get(fs, 'write') !== 'function' || typeof Reflect.get(fs, 'close') !== 'function')) {
    throw new Error('Prebuilt MEMFS saves require write and close');
  }
  for (const { path } of payloads) {
    requireAbsolute(path);
    if (
      options &&
      (path === options.saveRoot || path.startsWith(`${options.saveRoot}/`) || options.saveRoot.startsWith(`${path}/`))
    ) {
      throw new Error('Prebuilt payload overlaps the save root');
    }
  }
  options?.storage.attachMemfs(fs);
  writePayloads(fs, payloads);
  if (!options || !paths) return { beforeCapture() {}, dispose() {} };
  const observer = new SaveObserver(fs, paths, options);
  try {
    options.onStorageAttached();
  } catch (error) {
    observer.dispose();
    throw error;
  }
  return { beforeCapture: () => observer.beforeCapture(), dispose: () => observer.dispose() };
}
