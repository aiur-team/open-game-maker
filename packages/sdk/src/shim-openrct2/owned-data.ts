import { IMPORTED_SAVE_MAX_BYTES } from '@ogm/contracts/browser';

import { createMemfsStorage, type ExternalMemfs } from '../external/storage/memfs.js';
import { validOwnedDataFiles } from '../owned-data/validation.js';
import {
  assertOwnedDataSaveIsolation,
  mountOwnedData,
  type OwnedDataFile,
  type OwnedDataWorkerFs,
} from '../owned-data/index.js';

const mount = '/RCT';
const saveRoot = '/persistent';
const parkFile = 'ogm.park';
const maxPackBytes = 8 * 1024 ** 3;
const gameDirectories = new Map(
  ['Data', 'ObjData', 'Landscapes', 'Saved Games', 'Scenarios', 'Tracks'].map((name) => [name.toLowerCase(), name]),
);
type OpenRCT2Fs = OwnedDataWorkerFs & ExternalMemfs & { filesystems: { MEMFS: unknown } };

function requireSaveRoot(fs: OpenRCT2Fs, workerFs: unknown): void {
  const resolved = fs.lookupPath(saveRoot, { follow: true });
  const type = resolved.node?.mount?.type;
  if (
    resolved.path !== saveRoot ||
    !type ||
    !fs.filesystems?.MEMFS ||
    type !== fs.filesystems.MEMFS ||
    type === workerFs ||
    typeof type.syncfs === 'function' ||
    !fs.isDir(fs.lstat(saveRoot).mode)
  ) {
    throw new Error('OpenRCT2 needs a separate in-memory save root');
  }
}

/** Mount the player's files inside an engine worker and limit save access to its native park file. */
export function mountOpenRCT2OwnedData(fs: OpenRCT2Fs, workerFs: unknown, files: readonly OwnedDataFile[]) {
  if (!validOwnedDataFiles(files, maxPackBytes) || !files.some((file) => file.path.toLowerCase() === 'data/g1.dat')) {
    throw new Error('OpenRCT2 needs the player-owned Data/g1.dat');
  }
  requireSaveRoot(fs, workerFs);
  const normalized = files.map(({ path, blob }) => {
    const slash = path.indexOf('/');
    const name = slash < 0 ? undefined : gameDirectories.get(path.slice(0, slash).toLowerCase());
    return { path: name ? name + path.slice(slash) : path, blob };
  });
  const unmount = mountOwnedData(fs, {
    workerFs,
    mount,
    files: normalized,
    maxBytes: maxPackBytes,
    savePaths: [saveRoot],
  });
  const storage = createMemfsStorage(saveRoot, [parkFile], IMPORTED_SAVE_MAX_BYTES);
  storage.attach(fs);
  let disposed = false;
  const check = () => {
    if (disposed) throw new Error('OpenRCT2 data mount is disposed');
    requireSaveRoot(fs, workerFs);
    assertOwnedDataSaveIsolation(fs, { workerFs, mount, savePaths: [saveRoot] });
  };
  return {
    capturePark(): Uint8Array | undefined {
      check();
      const bytes = storage.entries().get(parkFile);
      if (bytes && !bytes.byteLength) throw new Error('OpenRCT2 park save is empty');
      return bytes;
    },
    restorePark(bytes: Uint8Array): void {
      if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > IMPORTED_SAVE_MAX_BYTES) {
        throw new Error('Invalid OpenRCT2 park save');
      }
      check();
      storage.restore(new Map([[parkFile, new Uint8Array(bytes)]]));
    },
    dispose(): void {
      if (disposed) return;
      unmount();
      disposed = true;
      storage.dispose();
    },
  };
}
