import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAssetImages } from './asset-image.js';
import type { AssetResult } from './asset-client.js';

const root = 'https://games.example.test/frame/game/build/';
const response = (value: string, type = 'image/png'): AssetResult => ({
  status: 200,
  headers: { 'x-ogm-asset-content-type': type },
  body: new TextEncoder().encode(value).buffer,
});
let cleanup: (() => void) | undefined;
beforeEach(() => {
  cleanup = undefined;
});
afterEach(() => {
  cleanup?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('experimental authenticated image adapter', () => {
  it('loads Image.src and setAttribute through the bounded reader as typed blobs', async () => {
    const request = vi.fn().mockResolvedValue(response('pixels'));
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:image-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = new Image();
    image.src = './first.png#icon';
    await vi.waitFor(() => expect(image.getAttribute('src')).toBe('blob:image-0#icon'));
    expect(image.src).toBe(`${root}first.png#icon`);
    expect(create.mock.calls[0]![0]).toBeInstanceOf(Blob);
    expect((create.mock.calls[0]![0] as Blob).type).toBe('image/png');
    image.setAttribute('SRC', `/a/${'a'.repeat(64)}.png`);
    expect(revoke).toHaveBeenCalledWith('blob:image-0');
    await vi.waitFor(() => expect(image.getAttribute('src')).toBe('blob:image-1'));
    expect(request.mock.calls.map(([path]) => path)).toEqual(['first.png', `a/${'a'.repeat(64)}.png`]);
    expect(request.mock.calls[0]![1]).toEqual(
      expect.objectContaining({ method: 'GET', maximumBytes: 32 * 1024 * 1024, signal: expect.any(AbortSignal) }),
    );
    bridge.dispose();
    expect(revoke).toHaveBeenCalledWith('blob:image-1');
  });

  it('aborts replaced reads and cannot install a stale response', async () => {
    let resolveFirst!: (value: AssetResult) => void;
    const request = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<AssetResult>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(response('new'));
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:new');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = document.createElement('img');
    image.src = 'old.png';
    const firstSignal = request.mock.calls[0]![1].signal as AbortSignal;
    image.src = 'new.png';
    expect(firstSignal.aborted).toBe(true);
    await vi.waitFor(() => expect(image.getAttribute('src')).toBe('blob:new'));
    resolveFirst(response('stale'));
    await Promise.resolve();
    expect(create).toHaveBeenCalledOnce();
    expect(image.src).toBe(`${root}new.png`);
    image.removeAttribute('src');
    expect(image.getAttribute('src')).toBeNull();
  });

  it('rejects srcset and fails closed on external image URLs', async () => {
    const request = vi.fn();
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = new Image();
    const error = vi.fn();
    image.addEventListener('error', error);
    expect(() => {
      image.srcset = 'image.png 2x';
    }).toThrow('srcset');
    expect(() => image.setAttribute('srcset', 'image.png 2x')).toThrow('srcset');
    image.src = 'https://evil.example/secret';
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(request).not.toHaveBeenCalled();
    expect(image.getAttribute('src')).toBeNull();
  });

  it('keeps data and blob image URLs on the native path', () => {
    const request = vi.fn();
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = new Image();
    image.src = 'data:image/png;base64,AQID';
    expect(image.getAttribute('src')).toBe('data:image/png;base64,AQID');
    image.setAttribute('src', 'blob:https://example.test/owned');
    expect(image.getAttribute('src')).toBe('blob:https://example.test/owned');
    expect(request).not.toHaveBeenCalled();
  });

  it('suppresses stale errors when an invalid source is immediately replaced', async () => {
    const bridge = installAssetImages(root, 'game', 'build', { request: vi.fn() });
    cleanup = bridge.dispose;
    const image = new Image();
    const onError = vi.fn();
    image.addEventListener('error', onError);
    image.src = 'https://evil.example/image';
    image.src = 'data:image/png;base64,AQID';
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });

  it('aborts pending work on disposal and restores native setters', async () => {
    let resolve!: (value: AssetResult) => void;
    const request = vi.fn().mockImplementation(
      () =>
        new Promise<AssetResult>((done) => {
          resolve = done;
        }),
    );
    const create = vi.spyOn(URL, 'createObjectURL');
    const native = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!.set;
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = new Image();
    image.src = 'pending.png';
    const signal = request.mock.calls[0]![1].signal as AbortSignal;
    bridge.dispose();
    expect(signal.aborted).toBe(true);
    expect(Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!.set).toBe(native);
    resolve(response('late'));
    await Promise.resolve();
    expect(create).not.toHaveBeenCalled();
  });

  it('reports a synchronous request failure as an image error', async () => {
    const request = vi.fn((): Promise<AssetResult> => {
      throw new Error('closed');
    });
    const bridge = installAssetImages(root, 'game', 'build', { request });
    cleanup = bridge.dispose;
    const image = new Image();
    const onError = vi.fn();
    image.addEventListener('error', onError);
    expect(() => {
      image.src = 'gone.png';
    }).not.toThrow();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(image.getAttribute('src')).toBeNull();
  });

  it('bounds retained image bytes and frees the budget on reassignment', async () => {
    const request = vi.fn().mockResolvedValue(response('1234'));
    let count = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:budget-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const bridge = installAssetImages(root, 'game', 'build', { request }, { maxRetainedBytes: 4 });
    cleanup = bridge.dispose;
    const first = new Image();
    const second = new Image();
    const error = vi.fn();
    second.addEventListener('error', error);
    first.src = 'first.png';
    await vi.waitFor(() => expect(first.getAttribute('src')).toBe('blob:budget-0'));
    second.src = 'second.png';
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(second.getAttribute('src')).toBeNull();
    first.removeAttribute('src');
    expect(revoke).toHaveBeenCalledWith('blob:budget-0');
    second.src = 'second.png';
    await vi.waitFor(() => expect(second.getAttribute('src')).toBe('blob:budget-1'));
  });

  it('waits for authenticated assignment before native decode and rejects replaced assignments', async () => {
    const proto = HTMLImageElement.prototype;
    const old = Object.getOwnPropertyDescriptor(proto, 'decode');
    let resolveDecode!: () => void;
    const decode = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDecode = resolve;
        }),
    );
    Object.defineProperty(proto, 'decode', { configurable: true, writable: true, value: decode });
    try {
      let resolveRead!: (value: AssetResult) => void;
      const request = vi.fn().mockImplementation(
        () =>
          new Promise<AssetResult>((resolve) => {
            resolveRead = resolve;
          }),
      );
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:decoded');
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
      const bridge = installAssetImages(root, 'game', 'build', { request });
      cleanup = bridge.dispose;
      const image = new Image();
      image.src = 'first.png';
      const pending = image.decode();
      expect(decode).not.toHaveBeenCalled();
      resolveRead(response('pixels'));
      await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
      image.src = 'data:image/png;base64,AQID';
      await expect(pending).rejects.toMatchObject({ name: 'EncodingError' });
      resolveDecode();
      bridge.dispose();
    } finally {
      cleanup?.();
      if (old) Object.defineProperty(proto, 'decode', old);
      else delete (proto as Partial<HTMLImageElement>).decode;
    }
  });

  it('reclaims a finalized image reservation without waiting for explicit disposal', async () => {
    let finalize!: () => void;
    class SimulatedFinalizer {
      private callback: (held: unknown) => void;
      constructor(callback: (held: unknown) => void) {
        this.callback = callback;
      }
      register(_target: object, held: unknown) {
        finalize = () => this.callback(held);
      }
      unregister() {
        return true;
      }
    }
    vi.stubGlobal('FinalizationRegistry', SimulatedFinalizer);
    const request = vi.fn().mockResolvedValue(response('1234'));
    let count = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:finalized-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const bridge = installAssetImages(root, 'game', 'build', { request }, { maxRetainedBytes: 4 });
    cleanup = bridge.dispose;
    const first = new Image();
    first.src = 'first.png';
    await vi.waitFor(() => expect(first.getAttribute('src')).toBe('blob:finalized-0'));
    finalize();
    expect(revoke).toHaveBeenCalledWith('blob:finalized-0');
    const second = new Image();
    second.src = 'second.png';
    await vi.waitFor(() => expect(second.getAttribute('src')).toBe('blob:finalized-1'));
  });
});
