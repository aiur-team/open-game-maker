// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mountOpenRCT2OwnedData } from './owned-data.js';

const workerFs = {};
const memfs = {};
const owned = [{ path: 'Data/g1.dat', blob: new Blob(['player-owned bytes']) }];

function filesystem() {
  let mounted = false;
  let save: Uint8Array | undefined;
  let rootType: { syncfs?: unknown } = memfs;
  let saveRoot = '/persistent';
  let fileMode = 1;
  return {
    fs: {
      filesystems: { MEMFS: memfs },
      mkdir: vi.fn(),
      rmdir: vi.fn(),
      mount: vi.fn(() => {
        mounted = true;
      }),
      unmount: vi.fn(() => {
        mounted = false;
      }),
      lookupPath: vi.fn((path: string) => ({
        path: path === '/persistent' ? saveRoot : path,
        node: { mount: { type: path === '/RCT' && mounted ? workerFs : rootType } },
      })),
      lstat: vi.fn((path: string) => {
        if (path === '/persistent') return { mode: 2, size: 0 };
        if (path === '/persistent/ogm.park' && save) return { mode: fileMode, size: save.byteLength };
        throw { errno: 44 };
      }),
      isFile: (mode: number) => mode === 1,
      isDir: (mode: number) => mode === 2,
      readFile: vi.fn(() => save!),
      writeFile: vi.fn((_path: string, value: Uint8Array) => {
        save = value.slice();
      }),
      unlink: vi.fn(() => {
        save = undefined;
      }),
    },
    setRootType: (value: { syncfs?: unknown }) => {
      rootType = value;
    },
    setSaveRoot: (value: string) => {
      saveRoot = value;
    },
    setFileMode: (value: number) => {
      fileMode = value;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('OpenRCT2 private data and park saves', () => {
  it('mounts a private pack and captures only the separate native park', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const { fs } = filesystem();
    const data = mountOpenRCT2OwnedData(fs, workerFs, owned);
    const park = new Uint8Array([8, 3, 9]);
    data.restorePark(park);
    park[0] = 0;
    expect(data.capturePark()).toEqual(new Uint8Array([8, 3, 9]));
    expect(fs.mount).toHaveBeenCalledWith(workerFs, { blobs: [{ name: 'Data/g1.dat', data: owned[0]!.blob }] }, '/RCT');
    expect(fs.readFile).toHaveBeenCalledWith('/persistent/ogm.park');
    data.dispose();
    data.dispose();
    expect(fs.unmount).toHaveBeenCalledOnce();
    expect(() => data.capturePark()).toThrow();
  });

  it('canonicalizes known original-game directory names after rejecting ambiguous paths', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fixture = filesystem();
    const blob = new Blob(['synthetic']);
    const files = [
      'data/G1.DAT',
      'objdata/object.dat',
      'landscapes/a.sc6',
      'saved games/b.sv6',
      'scenarios/c.sc6',
      'tracks/d.td6',
    ].map((path) => ({ path, blob }));
    const data = mountOpenRCT2OwnedData(fixture.fs, workerFs, files);
    expect(fixture.fs.mount).toHaveBeenCalledWith(
      workerFs,
      {
        blobs: [
          'Data/G1.DAT',
          'ObjData/object.dat',
          'Landscapes/a.sc6',
          'Saved Games/b.sv6',
          'Scenarios/c.sc6',
          'Tracks/d.td6',
        ].map((name) => ({ name, data: blob })),
      },
      '/RCT',
    );
    data.dispose();
    const ambiguous = filesystem();
    expect(() =>
      mountOpenRCT2OwnedData(ambiguous.fs, workerFs, [files[0]!, { path: 'Data/other.dat', blob }]),
    ).toThrow();
    expect(ambiguous.fs.mount).not.toHaveBeenCalled();
  });

  it('rejects a missing marker, save aliases, and non-MEMFS mounts before touching the pack', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const missing = filesystem();
    expect(() =>
      mountOpenRCT2OwnedData(missing.fs, workerFs, [{ path: 'Data/other.dat', blob: new Blob(['x']) }]),
    ).toThrow();
    expect(missing.fs.mount).not.toHaveBeenCalled();
    const alias = filesystem();
    alias.setSaveRoot('/RCT');
    expect(() => mountOpenRCT2OwnedData(alias.fs, workerFs, owned)).toThrow();
    expect(alias.fs.mount).not.toHaveBeenCalled();
    const persistent = filesystem();
    persistent.setRootType({ syncfs() {} });
    expect(() => mountOpenRCT2OwnedData(persistent.fs, workerFs, owned)).toThrow();
    expect(persistent.fs.mount).not.toHaveBeenCalled();
    const proxy = filesystem();
    proxy.setRootType({});
    expect(() => mountOpenRCT2OwnedData(proxy.fs, workerFs, owned)).toThrow();
    expect(proxy.fs.mount).not.toHaveBeenCalled();
  });

  it('refuses symlink-like saves, empty saves, and isolation changes before reading', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fixture = filesystem();
    const data = mountOpenRCT2OwnedData(fixture.fs, workerFs, owned);
    expect(data.capturePark()).toBeUndefined();
    expect(() => data.restorePark(new Uint8Array())).toThrow();
    data.restorePark(new Uint8Array([5]));
    fixture.setFileMode(3);
    expect(() => data.capturePark()).toThrow();
    expect(fixture.fs.readFile).not.toHaveBeenCalled();
    fixture.setFileMode(1);
    fixture.setSaveRoot('/RCT');
    expect(() => data.capturePark()).toThrow();
    expect(fixture.fs.readFile).not.toHaveBeenCalled();
  });
});
