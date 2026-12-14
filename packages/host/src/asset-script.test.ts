import { afterEach, expect, it, vi } from 'vitest';
import { installAssetScripts } from './asset-script.js';
import type { AssetResult } from './asset-client.js';
import * as moduleSource from './module-source.js';

const root = 'https://games.example.test/frame/game/build/';
const response = (value: string): AssetResult => ({
  status: 200,
  headers: {},
  body: new TextEncoder().encode(value).buffer,
});
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('reserves the script byte budget while integrity checks are pending', async () => {
  let finish!: () => void;
  vi.spyOn(moduleSource, 'verifyIntegrity').mockImplementation(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const request = vi.fn().mockResolvedValue(response('12345'));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:script');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  dispose = installAssetScripts(root, { request }, { maxRetainedBytes: 8 }).dispose;
  const first = document.createElement('script');
  first.src = 'first.js';
  document.body.append(first);
  await vi.waitFor(() => expect(moduleSource.verifyIntegrity).toHaveBeenCalledOnce());
  const second = document.createElement('script');
  const error = vi.fn();
  second.addEventListener('error', error);
  second.src = 'second.js';
  document.body.append(second);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(moduleSource.verifyIntegrity).toHaveBeenCalledOnce();
  finish();
  await vi.waitFor(() => expect(first.getAttribute('src')).toBe('blob:script'));
  first.dispatchEvent(new Event('load'));
  expect(first.src).toBe(`${root}first.js`);
});

it('authenticates dynamic script sources before installing their bytes', async () => {
  const request = vi.fn().mockResolvedValue(response('window.loaded = true'));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:script');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  dispose = installAssetScripts(root, { request }).dispose;
  const script = document.createElement('script');
  script.src = './loader.js';
  document.body.append(script);
  expect(script.src).toBe(`${root}loader.js`);
  expect(script.getAttribute('src')).toBeNull();
  await vi.waitFor(() => expect(script.getAttribute('src')).toBe('blob:script'));
  expect(request).toHaveBeenCalledWith(
    'loader.js',
    expect.objectContaining({ method: 'GET', maximumBytes: 16 * 1024 * 1024, signal: expect.any(AbortSignal) }),
  );
  script.removeAttribute('src');
  expect(revoke).toHaveBeenCalledWith('blob:script');
});

it('keeps insertion order when an ordered script gets its source after insertion', async () => {
  let resolveFirst!: (value: AssetResult) => void;
  const request = vi
    .fn()
    .mockImplementationOnce(() => new Promise<AssetResult>((resolve) => (resolveFirst = resolve)))
    .mockResolvedValueOnce(response('second'));
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:second').mockReturnValueOnce('blob:first');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  dispose = installAssetScripts(root, { request }).dispose;

  const first = document.createElement('script');
  first.async = false;
  first.src = 'first.js';
  document.body.append(first);
  const second = document.createElement('script');
  second.async = false;
  document.body.append(second);
  second.src = 'second.js';

  await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(second.getAttribute('src')).toBeNull();
  resolveFirst(response('first'));
  await vi.waitFor(() => expect(first.getAttribute('src')).toBe('blob:first'));
  expect(second.getAttribute('src')).toBe('blob:second');
});

it('rejects outside URLs and does not install a replaced response', async () => {
  let resolve!: (value: AssetResult) => void;
  const request = vi.fn().mockImplementationOnce(() => new Promise<AssetResult>((done) => (resolve = done)));
  const create = vi.spyOn(URL, 'createObjectURL');
  dispose = installAssetScripts(root, { request }).dispose;
  const script = document.createElement('script');
  const error = vi.fn();
  script.addEventListener('error', error);
  script.setAttribute('src', 'first.js');
  const signal = request.mock.calls[0]![1].signal as AbortSignal;
  script.src = 'https://other.example/script.js';
  expect(signal.aborted).toBe(true);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  resolve(response('stale'));
  await Promise.resolve();
  expect(create).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
});

it('rejects a script changed to module type before insertion', async () => {
  const request = vi.fn().mockResolvedValue(response('export const value = 1'));
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:script');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  dispose = installAssetScripts(root, { request }).dispose;
  const script = document.createElement('script');
  const error = vi.fn();
  script.addEventListener('error', error);
  script.src = 'entry.js';
  script.type = 'module';
  document.body.append(script);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(script.getAttribute('src')).toBeNull();
  expect(revoke).toHaveBeenCalledWith('blob:script');
});
