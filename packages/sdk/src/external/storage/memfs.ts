/** The filesystem surface available once an Emscripten module finishes its noInitialRun factory. */
export interface ExternalMemfs {
  lstat(path: string): { mode: number; size: number };
  isFile(mode: number): boolean;
  isDir(mode: number): boolean;
  mkdir(path: string): unknown;
  rmdir(path: string): unknown;
  /** Only a declared folder needs it. */
  readdir?(path: string): string[];
  readFile(path: string): Uint8Array;
  writeFile(path: string, bytes: Uint8Array): void;
  unlink(path: string): void;
}

/** Every file in the save folder, whatever its name, except the paths in `exclude`. */
export type MemfsFolder = { readonly exclude: readonly string[] };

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

function isExcluded(folder: MemfsFolder, file: string): boolean {
  return folder.exclude.some((path) => file === path || file.startsWith(`${path}/`));
}

function folderFiles(fs: ExternalMemfs, root: string, folder: MemfsFolder): string[] {
  if (!fs.readdir) throw new Error('A declared MEMFS save folder needs the readdir of its filesystem');
  for (const path of [...parentDirectories(root), root]) {
    const directory = lstat(fs, path);
    if (!directory) return [];
    if (!fs.isDir(directory.mode)) throw new Error('Imported save folder is not a regular directory');
  }
  const files: string[] = [];
  const pending = [''];
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    for (const name of fs.readdir(`${root}/${parent}`.replace(/\/$/u, ''))) {
      const file = `${parent}${name}`;
      if (name === '.' || name === '..' || isExcluded(folder, file)) continue;
      const { mode } = fs.lstat(`${root}/${file}`);
      if (fs.isDir(mode)) pending.push(`${file}/`);
      else if (fs.isFile(mode) && isPortableRelativeFile(file)) files.push(file);
      else throw new Error(`Imported save folder holds a file that cannot be saved: ${file}`);
    }
  }
  return files.sort();
}

type Files = ReadonlyMap<string, Uint8Array>;

/** The declared files, or what the folder holds now and `files` adds to it. */
function savePaths(fs: ExternalMemfs, root: string, declared: readonly string[] | MemfsFolder, files?: Files) {
  if (!('exclude' in declared)) return declared;
  return [...new Set([...folderFiles(fs, root, declared), ...(files?.keys() ?? [])])].sort();
}

export function createMemfsStorage(root: string, declared: readonly string[] | MemfsFolder, limit: number) {
  let attached: ExternalMemfs | undefined;
  let pending: Files | undefined;

  function entries(fs: ExternalMemfs) {
    const snapshots = new Map<string, Uint8Array>();
    let total = 0;
    for (const file of savePaths(fs, root, declared)) {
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
    for (const file of savePaths(fs, root, declared, files)) {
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
      for (const file of touched) {
        if (!prior.has(file) && inspect(fs, `${root}/${file}`)) fs.unlink(`${root}/${file}`);
      }
      // A new folder may have the name of an old file, so it goes before that file comes back.
      for (const directory of created.reverse()) fs.rmdir(directory);
      for (const file of touched) {
        const bytes = prior.get(file);
        if (bytes) fs.writeFile(`${root}/${file}`, bytes);
      }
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
    accepts: (file: string) =>
      'exclude' in declared ? isPortableRelativeFile(file) && !isExcluded(declared, file) : declared.includes(file),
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
