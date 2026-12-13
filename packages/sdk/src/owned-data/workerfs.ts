import { validOwnedDataFiles, validRelativePath, type OwnedDataFile } from './validation.js';

/** Minimal Emscripten FS interface. WORKERFS is read-only and is only available in a worker. */
export interface OwnedDataWorkerFs {
  mkdir(path: string): unknown;
  lookupPath(
    path: string,
    options: { follow: true },
  ): {
    path: string;
    node: { mount: { type: { syncfs?: unknown } } };
  };
  mount(type: unknown, options: { blobs: { name: string; data: Blob }[] }, mountpoint: string): unknown;
  unmount(path: string): void;
  rmdir(path: string): void;
}

function validAbsolutePath(path: string): boolean {
  return path.startsWith('/') && validRelativePath(path.slice(1));
}

function validMountPath(path: string): boolean {
  return (
    validAbsolutePath(path) &&
    !['dev', 'proc', 'sys', 'tmp', 'home', 'persistent'].includes(
      path.slice(1).split('/')[0]!.normalize('NFC').toLowerCase(),
    )
  );
}

function overlaps(a: string, b: string): boolean {
  a = a.normalize('NFC').toLowerCase().normalize('NFC');
  b = b.normalize('NFC').toLowerCase().normalize('NFC');
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

type FileSystemLookup = Pick<OwnedDataWorkerFs, 'lookupPath'>;

function separateSavePaths(
  fs: FileSystemLookup,
  savePaths: readonly string[],
  configuredMount: string,
  resolvedMount: string,
): boolean {
  return (
    Array.isArray(savePaths) &&
    savePaths.every((path) => {
      if (!validAbsolutePath(path) || overlaps(path, configuredMount) || overlaps(path, resolvedMount)) return false;
      const resolved = fs.lookupPath(path, { follow: true }).path;
      return validAbsolutePath(resolved) && !overlaps(resolved, resolvedMount);
    })
  );
}

function nonPersistentAncestors(fs: FileSystemLookup, parent: string): boolean {
  // syncfs walks nested mounts, so a persistent filesystem anywhere above the data mount is unsafe.
  let ancestor = '';
  for (const part of ['', ...parent.split('/').filter(Boolean)]) {
    if (part) ancestor += `/${part}`;
    const type = fs.lookupPath(ancestor || '/', { follow: true }).node?.mount?.type;
    if (!type || typeof type.syncfs === 'function') return false;
  }
  return true;
}

/** Check the mounted path and the adapter's save roots immediately before an allowlisted save export. */
export function assertOwnedDataSaveIsolation(
  fs: FileSystemLookup,
  options: { workerFs: unknown; mount: string; savePaths: readonly string[] },
): void {
  const { workerFs, mount, savePaths } = options;
  if (workerFs == null || !validMountPath(mount)) throw new Error('Cannot isolate owned data from saves');
  const mounted = fs.lookupPath(mount, { follow: true });
  // The reviewed adapter passes the canonical mount path used at boot. Do not follow a replacement alias.
  if (
    mounted.path !== mount ||
    mounted.node?.mount?.type !== workerFs ||
    !separateSavePaths(fs, savePaths, mount, mount) ||
    !nonPersistentAncestors(fs, mount.slice(0, mount.lastIndexOf('/')))
  )
    throw new Error('Cannot isolate owned data from saves');
}

/**
 * Mount a host-selected pack on a new WORKERFS directory. Filesystem writes to WORKERFS fail rather than entering an
 * IndexedDB save. The adapter must export only its declared savePaths and must never serialize the data mount itself;
 * arbitrary game code remains trusted and could still explicitly copy bytes into a save or a network message.
 */
export function mountOwnedData(
  fs: OwnedDataWorkerFs,
  options: {
    workerFs: unknown;
    mount: string;
    files: readonly OwnedDataFile[];
    maxBytes: number;
    savePaths: readonly string[];
  },
): () => void {
  if (
    typeof document !== 'undefined' ||
    typeof (globalThis as { FileReaderSync?: unknown }).FileReaderSync !== 'function' ||
    options.workerFs == null ||
    !validMountPath(options.mount) ||
    !validOwnedDataFiles(options.files, options.maxBytes)
  )
    throw new Error('Cannot mount owned data');
  // The mount parent and save roots must exist so aliases can be resolved before any filesystem mutation.
  const parent = options.mount.slice(0, options.mount.lastIndexOf('/'));
  const resolvedParent = fs.lookupPath(parent || '/', { follow: true }).path;
  const name = options.mount.slice(options.mount.lastIndexOf('/') + 1);
  const resolvedMount = `${resolvedParent === '/' ? '' : resolvedParent}/${name}`;
  if (
    !validMountPath(resolvedMount) ||
    !separateSavePaths(fs, options.savePaths, options.mount, resolvedMount) ||
    !nonPersistentAncestors(fs, resolvedParent)
  )
    throw new Error('Cannot mount owned data');
  // The final directory must be fresh so no existing data is hidden.
  fs.mkdir(resolvedMount);
  try {
    fs.mount(
      options.workerFs,
      { blobs: options.files.map(({ path, blob }) => ({ name: path, data: blob })) },
      resolvedMount,
    );
  } catch (error) {
    fs.rmdir(resolvedMount);
    throw error;
  }
  let mounted = true;
  return () => {
    if (!mounted) return;
    fs.unmount(resolvedMount);
    fs.rmdir(resolvedMount);
    mounted = false;
  };
}
