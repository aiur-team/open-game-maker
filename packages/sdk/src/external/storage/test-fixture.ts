import type { ExternalMemfs, ExternalStorageConfig } from '../storage.js';

export const storageConfig = {
  saveSchemaVersion: 1,
  compatibility: {
    upstream: 'counter-source',
    engine: 'counter-engine',
    game: 'counter',
    mods: [],
    shim: 'counter-shim',
    format: 'scoped-storage-v1',
    namespace: 'counter-storage',
  },
  localStorage: ['save'],
  indexedDB: { name: 'progress', version: 2, stores: [{ name: 'players', keys: ['hero'] }] },
  memfs: { root: '/home/player', files: ['profile.dat'] },
} satisfies ExternalStorageConfig;

export function makeMemfs(): ExternalMemfs & { symlink(path: string): void } {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set(['/', '/home', '/home/player']);
  const links = new Set<string>();
  return {
    lstat(path) {
      if (links.has(path)) return { mode: 3, size: 0 };
      if (dirs.has(path)) return { mode: 1, size: 0 };
      const bytes = files.get(path);
      if (!bytes) throw Object.assign(new Error('File does not exist'), { code: 'ENOENT' });
      return { mode: 2, size: bytes.length };
    },
    isFile: (mode) => mode === 2,
    isDir: (mode) => mode === 1,
    mkdir(path) {
      dirs.add(path);
    },
    rmdir(path) {
      dirs.delete(path);
    },
    readdir(path) {
      const below = [...files.keys(), ...dirs, ...links].filter((entry) => entry.startsWith(`${path}/`));
      return ['.', '..', ...new Set(below.map((entry) => entry.slice(path.length + 1).split('/')[0]!))];
    },
    readFile(path) {
      const bytes = files.get(path);
      if (!bytes) throw new Error('Missing regular fixture file');
      return new Uint8Array(bytes);
    },
    writeFile(path, bytes) {
      if (dirs.has(path)) throw new Error('Is a directory');
      files.set(path, new Uint8Array(bytes));
    },
    unlink(path) {
      files.delete(path);
      links.delete(path);
    },
    symlink(path) {
      files.delete(path);
      links.add(path);
    },
  };
}
