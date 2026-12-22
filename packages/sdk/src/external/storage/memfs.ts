/** The filesystem surface available once an Emscripten module finishes its noInitialRun factory. */
export interface ExternalMemfs {
  lstat(path: string): { mode: number; size: number };
  isFile(mode: number): boolean;
  isDir(mode: number): boolean;
  mkdir(path: string): unknown;
  rmdir(path: string): unknown;
  readFile(path: string): Uint8Array;
  writeFile(path: string, bytes: Uint8Array): void;
  unlink(path: string): void;
}

const unsafeComponent = /[<>:"\\|?*]/u;

export function isPortableRelativeFile(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 500 &&
    path
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          !unsafeComponent.test(part) &&
          !Array.from(part).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
          !/[. ]$/u.test(part) &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
      )
  );
}

export function lstat(fs: ExternalMemfs, path: string) {
  try {
    return fs.lstat(path);
  } catch (error) {
    // Emscripten's WASI errno table uses 44 for ENOENT.
    if (typeof error === 'object' && error !== null) {
      if (('errno' in error && error.errno === 44) || ('code' in error && error.code === 'ENOENT')) return undefined;
    }
    throw error;
  }
}

export function parentDirectories(path: string) {
  const parts = path.slice(1).split('/');
  return parts.slice(0, -1).map((_part, index) => `/${parts.slice(0, index + 1).join('/')}`);
}

function inspect(fs: ExternalMemfs, path: string) {
  for (const parent of parentDirectories(path)) {
    const directory = lstat(fs, parent);
    if (!directory) return undefined;
    if (!fs.isDir(directory.mode)) throw new Error('Imported save file has a non-directory or symlink parent');
  }
  const file = lstat(fs, path);
  if (file && !fs.isFile(file.mode)) throw new Error('Imported save path is not a regular file');
  return file;
}

export function createMemfsStorage(root: string, paths: readonly string[], limit: number) {
  type Files = ReadonlyMap<string, Uint8Array>;
  let attached: ExternalMemfs | undefined;
  let pending: Files | undefined;

  function entries(fs: ExternalMemfs) {
    const snapshots = new Map<string, Uint8Array>();
    let total = 0;
    for (const file of paths) {
      const path = `${root}/${file}`;
      const stat = inspect(fs, path);
      if (!stat) continue;
      if (!Number.isSafeInteger(stat.size) || stat.size < 0 || total + stat.size > limit) {
        throw new Error('Imported MEMFS save exceeds its byte limit');
      }
      const bytes = fs.readFile(path);
      total += bytes.byteLength;
      if (total > limit) throw new Error('Imported MEMFS save exceeds its byte limit');
      snapshots.set(file, new Uint8Array(bytes));
    }
    return snapshots;
  }

  function write(fs: ExternalMemfs, files: Files, touched: string[], created: string[]) {
    for (const file of paths) {
      const path = `${root}/${file}`;
      const existing = inspect(fs, path);
      const bytes = files.get(file);
      if (bytes) {
        for (const parent of parentDirectories(path)) {
          if (lstat(fs, parent)) continue;
          fs.mkdir(parent);
          created.push(parent);
        }
        touched.push(file);
        fs.writeFile(path, bytes);
      } else if (existing) {
        touched.push(file);
        fs.unlink(path);
      }
    }
  }

  function replace(fs: ExternalMemfs, files: Files) {
    // Inspect every declared path and snapshot prior bytes before mutating any file.
    const prior = entries(fs);
    const touched: string[] = [];
    const created: string[] = [];
    function rollback() {
      for (const file of touched.reverse()) {
        const path = `${root}/${file}`;
        const bytes = prior.get(file);
        if (bytes) fs.writeFile(path, bytes);
        else if (inspect(fs, path)) fs.unlink(path);
      }
      for (const directory of created.reverse()) fs.rmdir(directory);
    }
    try {
      write(fs, files, touched, created);
    } catch (error) {
      try {
        rollback();
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Could not restore the previous MEMFS save', {
          cause: rollbackError,
        });
      }
      throw error;
    }
    return rollback;
  }

  return {
    attach(fs: ExternalMemfs) {
      if (attached) throw new Error('Imported save filesystem is already attached');
      if (pending) replace(fs, pending);
      attached = fs;
      pending = undefined;
    },
    entries() {
      if (!attached) throw new Error('Imported save filesystem is not attached');
      return entries(attached);
    },
    restore(files: Files) {
      if (attached) return replace(attached, files);
      const prior = pending;
      pending = files;
      return () => {
        pending = prior;
      };
    },
    dispose() {
      attached = undefined;
      pending = undefined;
    },
  };
}
