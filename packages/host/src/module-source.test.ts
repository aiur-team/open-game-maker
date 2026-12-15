import { createHash, webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { createModuleHooks } from './module-source.js';

const root = 'https://games.example.test/r/game/build/';
const bytes = (value: string) => new TextEncoder().encode(value).buffer;
afterEach(() => vi.unstubAllGlobals());

it('uses the shim resolver and reads only the selected build', async () => {
  const read = vi.fn(async () => bytes('export const value = 1;'));
  const hooks = createModuleHooks(root, { read });
  const resolve = vi.fn(() => `${root}assets/module.js?rev=1#fragment`);
  expect(hooks.resolve('bare-name', `${root}entry.js`, resolve)).toBe(`${root}assets/module.js?rev=1#fragment`);
  expect(await hooks.source(`${root}assets/module.js?rev=1#fragment`, {})).toEqual({
    url: `${root}assets/module.js?rev=1#fragment`,
    type: 'js',
    source: 'export const value = 1;',
  });
  expect(read).toHaveBeenCalledWith('assets/module.js', 16 * 1024 * 1024);
  expect(() => hooks.resolve('other', root, () => 'https://evil.test/a.js')).toThrow('outside selected build');
  await expect(hooks.source(`${root}assets/a%2Fb.js`, {})).rejects.toThrow('invalid module path');
});

it('loads shared modules through the build broker and rejects malformed shared paths', async () => {
  const read = vi.fn(async () => bytes('export default 1'));
  const hooks = createModuleHooks(root, { read });
  const file = `${'a'.repeat(64)}.js`;
  const url = `https://games.example.test/a/${file}`;
  expect((await hooks.source(url, {})).source).toBe('export default 1');
  expect(read).toHaveBeenCalledWith(`a/${file}`, 16 * 1024 * 1024);
  await expect(hooks.source('https://games.example.test/a/not-a-hash.js', {})).rejects.toThrow(
    'outside selected build',
  );
});

it('preserves JSON module type, verifies integrity, and rejects unsafe CSS modules', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const source = '{"ok":true}';
  const hooks = createModuleHooks(root, { read: async () => bytes(source) });
  const integrity = `sha256-${createHash('sha256').update(source).digest('base64')}`;
  expect((await hooks.source(`${root}data.json`, { integrity })).type).toBe('json');
  await expect(hooks.source(`${root}style.css`, {})).rejects.toThrow('authenticated rewriting');
  await expect(
    hooks.source(`${root}data.json`, { integrity: 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' }),
  ).rejects.toThrow('integrity mismatch');
});

it('stops module reads at the graph limit while leaving other asset reads available', async () => {
  const close = vi.fn();
  const read = vi.fn(async () => bytes('1234'));
  const client = { read, close };
  const hooks = createModuleHooks(root, client, { maxModuleBytes: 4, maxGraphBytes: 8, maxModules: 4 });
  await hooks.source(`${root}one.js`, {});
  await hooks.source(`${root}two.js`, {});
  await expect(hooks.source(`${root}three.js`, {})).rejects.toThrow('module graph too large');
  expect(close).not.toHaveBeenCalled();
  await expect(hooks.source(`${root}four.js`, {})).rejects.toThrow('module graph unavailable');
  expect(read).toHaveBeenCalledWith('one.js', 4);
  expect(read).toHaveBeenCalledTimes(2);
});

it('reserves graph budget for concurrent reads and reuses unused reservations', async () => {
  const pending: ((value: ArrayBuffer) => void)[] = [];
  const read = vi.fn(() => new Promise<ArrayBuffer>((resolve) => pending.push(resolve)));
  const hooks = createModuleHooks(root, { read }, { maxModuleBytes: 4, maxGraphBytes: 8 });
  const reads = ['one', 'two', 'three'].map((name) => hooks.source(`${root}${name}.js`, {}));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  pending[0]!(bytes('12'));
  await reads[0];
  expect(read).toHaveBeenCalledTimes(2);
  pending[1]!(bytes('34'));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(read).toHaveBeenLastCalledWith('three.js', 4);
  pending[2]!(bytes('5678'));
  await expect(Promise.all(reads)).resolves.toHaveLength(3);
});

it('continues waiting requests after an optional module read fails', async () => {
  let rejectRead!: (error: Error) => void;
  const read = vi
    .fn()
    .mockImplementationOnce(() => new Promise<ArrayBuffer>((_resolve, reject) => (rejectRead = reject)))
    .mockResolvedValueOnce(bytes('1234'));
  const hooks = createModuleHooks(root, { read }, { maxModuleBytes: 4, maxGraphBytes: 4 });
  const first = hooks.source(`${root}one.js`, {});
  const waiting = hooks.source(`${root}two.js`, {});
  const outcomes = Promise.allSettled([first, waiting]);
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  rejectRead(new Error('denied'));
  expect((await outcomes).map((result) => result.status)).toEqual(['rejected', 'fulfilled']);
});
