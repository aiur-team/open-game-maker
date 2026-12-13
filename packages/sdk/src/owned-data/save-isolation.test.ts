// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { assertOwnedDataSaveIsolation } from './workerfs.js';

it('keeps save roots separate from the owned-data mount at capture time', () => {
  const workerFs = {};
  const paths = new Map([
    ['/', { path: '/', type: {} }],
    ['/RCT', { path: '/RCT', type: workerFs }],
    ['/saves', { path: '/saves', type: {} }],
  ]);
  const fs = {
    lookupPath(path: string) {
      const result = paths.get(path);
      if (!result) throw new Error('Missing test path');
      return { path: result.path, node: { mount: { type: result.type } } };
    },
  };
  const exportSave = vi.fn(() => new Blob(['save-only']));
  const capture = () => {
    assertOwnedDataSaveIsolation(fs, { workerFs, mount: '/RCT', savePaths: ['/saves'] });
    return exportSave();
  };

  expect(capture().size).toBe(9);
  paths.set('/saves', { path: '/RCT/Data', type: workerFs });
  expect(capture).toThrow('Cannot isolate owned data from saves');
  expect(exportSave).toHaveBeenCalledTimes(1);
});

it('refuses a changed or persistent data mount before capture', () => {
  const workerFs = {};
  const mount = '/cache/RCT';
  const capture = (type: object, parentType: object) =>
    assertOwnedDataSaveIsolation(
      {
        lookupPath: (path) => ({
          path,
          node: { mount: { type: path === mount ? type : path === '/cache' ? parentType : {} } },
        }),
      },
      { workerFs, mount, savePaths: ['/saves'] },
    );

  expect(() => capture(workerFs, {})).not.toThrow();
  expect(() => capture({}, {})).toThrow('Cannot isolate owned data from saves');
  expect(() => capture(workerFs, { syncfs() {} })).toThrow('Cannot isolate owned data from saves');
});
