// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mountOwnedData, type OwnedDataWorkerFs } from './workerfs.js';

const file = () => ({ path: 'Data/marker.dat', blob: new Blob(['invented']) });
const lookup = (path: string) => ({ path, node: { mount: { type: {} } } });
const makeFs = () => ({
  mkdir: vi.fn(),
  mkdirTree: vi.fn(),
  lookupPath: vi.fn(lookup),
  mount: vi.fn(),
  unmount: vi.fn(),
  rmdir: vi.fn(),
});

afterEach(() => vi.unstubAllGlobals());

describe('mountOwnedData', () => {
  it('exposes a worker-safe package entry without loading browser-only code', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "const entry = await import('@gm/sdk/owned-data'); console.log(typeof entry.mountOwnedData)",
      ],
      { encoding: 'utf8' },
    );
    expect(output.trim()).toBe('function');
  });

  it('rejects mounts inside persistent filesystem ancestors, including through another mount', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    fs.lookupPath.mockImplementation((path) => ({
      path,
      node: { mount: { mountpoint: path === '/data' ? '/data' : '/', type: path === '/data' ? { syncfs() {} } : {} } },
    }));
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/data/cache/owned',
        files: [file()],
        maxBytes: 100,
        savePaths: ['/data/saves'],
      }),
    ).toThrow();
    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.mount).not.toHaveBeenCalled();
  });

  it('fails closed when filesystem mount metadata is unavailable', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = {
      ...makeFs(),
      lookupPath: ((path: string) => ({ path })) as unknown as OwnedDataWorkerFs['lookupPath'],
    };
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/RCT',
        files: [file()],
        maxBytes: 100,
        savePaths: [],
      }),
    ).toThrow();
    expect(fs.mkdir).not.toHaveBeenCalled();
  });

  it('rejects inconsistent spelling of shared directories', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/RCT',
        maxBytes: 100,
        savePaths: [],
        files: [file(), { path: 'data/other.dat', blob: new Blob(['synthetic']) }],
      }),
    ).toThrow();
    expect(fs.mkdir).not.toHaveBeenCalled();
  });
  it('uses an explicitly exported WORKERFS backend without a filesystems table', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const workerFs = {};
    const fs = makeFs() satisfies OwnedDataWorkerFs;
    const entry = file();
    const unmount = mountOwnedData(fs, {
      workerFs,
      mount: '/RCT',
      files: [entry],
      maxBytes: 100,
      savePaths: ['/persistent'],
    });
    expect(fs.mkdir).toHaveBeenCalledWith('/RCT');
    expect(fs.mount).toHaveBeenCalledWith(workerFs, { blobs: [{ name: entry.path, data: entry.blob }] }, '/RCT');
    unmount();
    unmount();
    expect(fs.unmount).toHaveBeenCalledOnce();
    expect(fs.rmdir).toHaveBeenCalledOnce();
  });

  it('mounts a nested data path under an existing parent', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const directories = new Set(['/', '/RCT']);
    const fs = {
      mkdir: vi.fn((path: string) => {
        const parent = path.slice(0, path.lastIndexOf('/')) || '/';
        if (!directories.has(parent)) throw new Error('missing parent');
        directories.add(path);
      }),
      lookupPath: vi.fn(lookup),
      mount: vi.fn(),
      unmount: vi.fn(),
      rmdir: vi.fn((path: string) => {
        directories.delete(path);
      }),
    } satisfies OwnedDataWorkerFs;
    const unmount = mountOwnedData(fs, {
      workerFs: {},
      mount: '/RCT/data',
      files: [file()],
      maxBytes: 100,
      savePaths: ['/saves'],
    });
    expect(directories.has('/RCT/data')).toBe(true);
    unmount();
    expect(directories.has('/RCT/data')).toBe(false);
    expect(directories.has('/RCT')).toBe(true);
  });

  it('refuses save roots and mount parents that resolve into one another', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    fs.lookupPath.mockImplementation((path) => lookup(path === '/assets' ? '/persistent' : path));
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/assets/data',
        files: [file()],
        maxBytes: 100,
        savePaths: ['/persistent'],
      }),
    ).toThrow();
    fs.lookupPath.mockImplementation((path) => lookup(path === '/saves' ? '/RCT' : path));
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/RCT/data',
        files: [file()],
        maxBytes: 100,
        savePaths: ['/saves'],
      }),
    ).toThrow();
    expect(fs.mount).not.toHaveBeenCalled();
    fs.lookupPath.mockImplementation((path) => {
      if (path === '/saves') throw new Error('save root is missing');
      return lookup(path);
    });
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/RCT',
        files: [file()],
        maxBytes: 100,
        savePaths: ['/saves'],
      }),
    ).toThrow('save root is missing');
    expect(fs.mount).not.toHaveBeenCalled();
  });

  it('does not create missing parents under an alias into the save tree', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    const created: string[] = [];
    fs.mkdirTree.mockImplementation(() => {
      created.push('/persistent/new');
    });
    fs.lookupPath.mockImplementation((path) => {
      if (path === '/alias/new') {
        if (!created.length) throw new Error('missing mount parent');
        return lookup('/persistent/new');
      }
      return lookup(path);
    });
    expect(() =>
      mountOwnedData(fs, {
        workerFs: {},
        mount: '/alias/new/data',
        files: [file()],
        maxBytes: 100,
        savePaths: ['/persistent'],
      }),
    ).toThrow();
    expect(created).toEqual([]);
    expect(fs.mount).not.toHaveBeenCalled();
  });

  it('mounts and cleans up the resolved path when a safe parent is a symlink', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    fs.lookupPath.mockImplementation((path) => lookup(path === '/assets' ? '/cache' : path));
    const unmount = mountOwnedData(fs, {
      workerFs: {},
      mount: '/assets/data',
      files: [file()],
      maxBytes: 100,
      savePaths: ['/saves'],
    });
    expect(fs.mount).toHaveBeenCalledWith(expect.anything(), expect.anything(), '/cache/data');
    unmount();
    expect(fs.unmount).toHaveBeenCalledWith('/cache/data');
    expect(fs.rmdir).toHaveBeenCalledWith('/cache/data');
  });

  it('refuses overlapping saves, malformed mounts and unsupported environments', () => {
    const fs = makeFs();
    const options = { workerFs: {}, mount: '/RCT', files: [file()], maxBytes: 100, savePaths: ['/persistent'] };
    expect(() => mountOwnedData(fs, options)).toThrow();
    vi.stubGlobal('FileReaderSync', class {});
    for (const [mount, savePaths] of [
      ['/RCT', ['/RCT/save']],
      ['/RCT/data', ['/RCT']],
      ['/RCT', ['/rct/save']],
      ['/../RCT', ['/persistent']],
      ['/persistent/data', ['/saves']],
      ['/RCT', ['/']],
    ] as const) {
      expect(() => mountOwnedData(fs, { ...options, mount, savePaths })).toThrow();
    }
    expect(() => mountOwnedData(fs, { ...options, workerFs: undefined })).toThrow();
    expect(fs.mkdir).not.toHaveBeenCalled();
  });

  it('rejects unsafe and colliding filenames before invoking the filesystem', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = makeFs();
    const options = { workerFs: {}, mount: '/RCT', maxBytes: 100, savePaths: [] };
    for (const files of [
      [{ path: '../escape', blob: new Blob(['x']) }],
      [{ path: 'ToString/child', blob: new Blob(['x']) }],
      [
        { path: 'Data/é.dat', blob: new Blob(['x']) },
        { path: 'data/é.DAT', blob: new Blob(['x']) },
      ],
      [{ path: 'Data/marker.dat', blob: new Blob(['x'.repeat(101)]) }],
    ])
      expect(() => mountOwnedData(fs, { ...options, files })).toThrow();
    expect(fs.mkdir).not.toHaveBeenCalled();
  });

  it('removes the new mount directory when the mount fails', () => {
    vi.stubGlobal('FileReaderSync', class {});
    const fs = {
      ...makeFs(),
      mount: vi.fn(() => {
        throw new Error('mount failed');
      }),
    };
    expect(() =>
      mountOwnedData(fs, { workerFs: {}, mount: '/RCT', files: [file()], maxBytes: 100, savePaths: [] }),
    ).toThrow('mount failed');
    expect(fs.rmdir).toHaveBeenCalledWith('/RCT');
  });
});
