import { type DevicePlatform } from './platform.js';

type MemoryOptions = Pick<DevicePlatform, 'random'> & Partial<Pick<DevicePlatform, 'root' | 'now' | 'clockTrusted'>>;

/** An in-memory adapter for import previews and the QuickJS self-test. */
export function memoryPlatform({
  root = '/OGM',
  random,
  now = () => new Date(),
  clockTrusted = () => false,
}: MemoryOptions): DevicePlatform {
  const files = new Map<string, string>();
  const directories = new Set<string>();
  const clean = (path: string) => path.replace(/\/+$/, '');
  const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));
  const mkdirp = (path: string) => {
    let dir = clean(path);
    while (!directories.has(dir)) {
      directories.add(dir);
      if (dir === '') break;
      dir = parent(dir);
    }
  };
  const requireParent = (path: string) => {
    if (!directories.has(parent(path))) throw new Error('Device file directory is missing');
  };
  mkdirp(root);

  return {
    root,
    random,
    now,
    clockTrusted,
    fs: {
      readText: (path) => files.get(path) ?? null,
      writeAtomic(path, text, options) {
        requireParent(path);
        const previous = files.get(path);
        if (options?.backup && previous !== undefined) files.set(`${path}.bak`, previous);
        files.set(path, text);
      },
      appendText(path, text) {
        requireParent(path);
        files.set(path, (files.get(path) ?? '') + text);
      },
      list(path) {
        const dir = clean(path);
        if (!directories.has(dir)) return [];
        const names = new Set<string>();
        for (const entry of [...directories, ...files.keys()]) {
          if (entry !== dir && parent(entry) === dir) names.add(entry.slice(dir.length + 1));
        }
        return [...names].sort();
      },
      mkdirp,
      rename(from, to) {
        const text = files.get(from);
        if (text === undefined) throw new Error('Device file is missing');
        requireParent(to);
        if (from === to) return;
        files.set(to, text);
        files.delete(from);
      },
      remove: (path) => {
        files.delete(path);
      },
    },
  };
}
