import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssetRequestOptions, AssetResult } from './asset-client.js';
import { installAssetMedia } from './asset-media.js';

const root = 'https://games.example.test/frame/game/build/';
const result = (text: string, contentType = 'audio/ogg'): AssetResult => ({
  status: 200,
  headers: { 'x-ogm-asset-content-type': contentType },
  body: new TextEncoder().encode(text).buffer,
});
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('authenticated dynamic media', () => {
  it('reauthorizes media sources and posters when a pending node is cloned or imported', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const pending: ((value: AssetResult) => void)[] = [];
    const request = vi.fn(() => new Promise<AssetResult>((resolve) => pending.push(resolve)));
    let sequence = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:copy-${sequence++}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const originalClone = Node.prototype.cloneNode;
    const originalImport = Document.prototype.importNode;
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    video.poster = 'poster.png';
    const source = document.createElement('source');
    source.src = 'movie.mp4';
    video.append(source);
    const clone = video.cloneNode(true) as HTMLVideoElement;
    const imported = document.importNode(video, true);
    expect(request).toHaveBeenCalledTimes(6);
    for (const finish of pending) finish(result('media'));
    await vi.waitFor(() => expect(imported.querySelector('source')?.getAttribute('src')).toMatch(/^blob:/u));
    expect(clone.querySelector('source')?.src).toBe(`${root}movie.mp4`);
    expect(imported.poster).toBe(`${root}poster.png`);
    adapter.dispose();
    expect(Node.prototype.cloneNode).toBe(originalClone);
    expect(Document.prototype.importNode).toBe(originalImport);
  });
  it('authenticates audio, video poster and source assignments with typed blobs', async () => {
    const request = vi.fn().mockResolvedValue(result('bytes'));
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:media-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const audio = new Audio('sound.ogg');
    const video = document.createElement('video');
    const source = document.createElement('source');
    video.poster = 'poster.png#cover';
    source.setAttribute('SRC', `/a/${'a'.repeat(64)}.mp4`);
    await vi.waitFor(() => expect(source.getAttribute('src')).toMatch(/^blob:/u));
    expect(audio.src).toBe(`${root}sound.ogg`);
    expect(video.poster).toBe(`${root}poster.png#cover`);
    expect(video.getAttribute('poster')).toMatch(/#cover$/u);
    expect(source.src).toBe(`https://games.example.test/a/${'a'.repeat(64)}.mp4`);
    expect(request.mock.calls.map(([path]) => path)).toEqual(['sound.ogg', 'poster.png', `a/${'a'.repeat(64)}.mp4`]);
    expect((create.mock.calls[0]![0] as Blob).type).toBe('audio/ogg');
    expect(request.mock.calls[0]![1]).toEqual(
      expect.objectContaining({ method: 'GET', signal: expect.any(AbortSignal) }),
    );
    adapter.dispose();
    expect(revoke).toHaveBeenCalledTimes(3);
  });

  it('waits to play until pending sources are authenticated', async () => {
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const nativeLoad = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    let finish!: (value: AssetResult) => void;
    const request = vi.fn((path: string, options: AssetRequestOptions) => {
      if (!path || !options.signal) throw new Error('missing request context');
      return new Promise<AssetResult>((resolve) => (finish = resolve));
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pending');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    const source = document.createElement('source');
    source.src = 'movie.mp4';
    video.append(source);
    const playing = video.play();
    expect(nativePlay).not.toHaveBeenCalled();
    finish(result('video', 'video/mp4'));
    await playing;
    expect(nativePlay).toHaveBeenCalledOnce();
    expect(nativeLoad).toHaveBeenCalledOnce();
    expect(nativeLoad.mock.invocationCallOrder[0]!).toBeLessThan(nativePlay.mock.invocationCallOrder[0]!);
    expect(source.getAttribute('src')).toBe('blob:pending');
    const subsequentPlay = video.play();
    expect(nativePlay).toHaveBeenCalledTimes(2);
    await subsequentPlay;
  });

  it('cancels a deferred play immediately when paused and never starts it after the fetch completes', async () => {
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const nativePause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    let finish!: (value: AssetResult) => void;
    const request = vi.fn(() => new Promise<AssetResult>((resolve) => (finish = resolve)));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const audio = new Audio('track.ogg');
    const playing = audio.play();
    const repeated = audio.play();
    audio.pause();
    await expect(playing).rejects.toMatchObject({ name: 'AbortError' });
    await expect(repeated).rejects.toMatchObject({ name: 'AbortError' });
    expect(nativePause).toHaveBeenCalledOnce();
    finish(result('track'));
    await vi.waitFor(() => expect(audio.getAttribute('src')).toBe('blob:audio'));
    expect(nativePlay).not.toHaveBeenCalled();
    await audio.play();
    expect(nativePlay).toHaveBeenCalledOnce();
  });

  it('cancels pending playback when the source changes', async () => {
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const request = vi.fn(() => new Promise<AssetResult>(() => undefined));
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    const source = document.createElement('source');
    video.append(source);
    source.src = 'pending.mp4';
    const playing = video.play();
    source.removeAttribute('src');
    await expect(playing).rejects.toMatchObject({ name: 'AbortError' });
    expect(nativePlay).not.toHaveBeenCalled();
  });

  it('aborts replaced sources, suppresses stale replies and revokes on removal', async () => {
    let finish!: (value: AssetResult) => void;
    const request = vi
      .fn()
      .mockImplementationOnce(() => new Promise<AssetResult>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(result('next'));
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:new');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const audio = document.createElement('audio');
    audio.src = 'old.ogg';
    const signal = request.mock.calls[0]![1].signal as AbortSignal;
    audio.src = 'new.ogg';
    expect(signal.aborted).toBe(true);
    await vi.waitFor(() => expect(audio.getAttribute('src')).toBe('blob:new'));
    finish(result('stale'));
    await Promise.resolve();
    expect(create).toHaveBeenCalledOnce();
    audio.removeAttribute('src');
    expect(revoke).toHaveBeenCalledWith('blob:new');
  });

  it('allows native source fallback when one authenticated candidate is unavailable', async () => {
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const request = vi
      .fn()
      .mockResolvedValueOnce({ status: 404, headers: {}, body: new ArrayBuffer(0) })
      .mockResolvedValueOnce(result('supported', 'video/mp4'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:fallback');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    const first = document.createElement('source');
    const second = document.createElement('source');
    first.src = 'missing.webm';
    second.src = 'available.mp4';
    video.append(first, second);
    await video.play();
    expect(first.getAttribute('src')).toBeNull();
    expect(second.getAttribute('src')).toBe('blob:fallback');
    expect(nativePlay).toHaveBeenCalledOnce();
  });

  it('restarts selection for a source assigned after attachment without restarting active playback', async () => {
    const nativeLoad = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    let finish!: (value: AssetResult) => void;
    const request = vi.fn().mockImplementation(() => new Promise<AssetResult>((resolve) => (finish = resolve)));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:selection');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    const source = document.createElement('source');
    video.append(source);
    Object.defineProperty(video, 'networkState', { configurable: true, value: HTMLMediaElement.NETWORK_NO_SOURCE });
    source.src = 'movie.mp4';
    expect(nativeLoad).not.toHaveBeenCalled();
    finish(result('video', 'video/mp4'));
    await vi.waitFor(() => expect(nativeLoad).toHaveBeenCalledOnce());
    expect(source.getAttribute('src')).toBe('blob:selection');

    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    source.src = 'another.mp4';
    finish(result('video', 'video/mp4'));
    await vi.waitFor(() => expect(source.getAttribute('src')).toBe('blob:selection'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(nativeLoad).toHaveBeenCalledOnce();
  });

  it('rejects foreign resources and srcset and preserves data/blob URLs', async () => {
    const request = vi.fn();
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    const source = document.createElement('source');
    const error = vi.fn();
    video.addEventListener('error', error);
    video.src = 'https://other.example/video.mp4';
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(video.getAttribute('src')).toBeNull();
    expect(() => source.setAttribute('srcset', 'other.png 2x')).toThrow();
    video.src = 'data:video/mp4;base64,AQID';
    expect(video.getAttribute('src')).toBe('data:video/mp4;base64,AQID');
    source.src = 'blob:https://example.test/resource';
    expect(source.getAttribute('src')).toBe('blob:https://example.test/resource');
    expect(request).not.toHaveBeenCalled();
  });

  it('limits retained bytes, freeing capacity on reassignment and disposal', async () => {
    const request = vi.fn().mockResolvedValue(result('1234'));
    let count = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:budget-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const adapter = installAssetMedia(root, 'game', 'build', { request }, { maxRetainedBytes: 4 });
    dispose = adapter.dispose;
    const first = document.createElement('audio');
    const second = document.createElement('video');
    const error = vi.fn();
    second.addEventListener('error', error);
    first.src = 'a.ogg';
    await vi.waitFor(() => expect(first.getAttribute('src')).toBe('blob:budget-0'));
    second.src = 'b.mp4';
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    first.removeAttribute('src');
    second.src = 'b.mp4';
    await vi.waitFor(() => expect(second.getAttribute('src')).toBe('blob:budget-1'));
    adapter.dispose();
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('defers load until pending bytes arrive and aborts pending playback on disposal', async () => {
    const nativeLoad = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    let finish!: (value: AssetResult) => void;
    const request = vi.fn((path: string, options: AssetRequestOptions) => {
      if (!path || !options.signal) throw new Error('missing request context');
      return new Promise<AssetResult>((resolve) => (finish = resolve));
    });
    const create = vi.spyOn(URL, 'createObjectURL');
    const oldSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!.set;
    const oldAudio = globalThis.Audio;
    const adapter = installAssetMedia(root, 'game', 'build', { request });
    dispose = adapter.dispose;
    const video = document.createElement('video');
    video.src = 'pending.mp4';
    const playing = video.play();
    video.load();
    expect(nativeLoad).not.toHaveBeenCalled();
    adapter.dispose();
    await expect(playing).rejects.toMatchObject({ name: 'AbortError' });
    expect((request.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
    finish(result('late'));
    await Promise.resolve();
    expect(create).not.toHaveBeenCalled();
    expect(nativePlay).not.toHaveBeenCalled();
    expect(nativeLoad).not.toHaveBeenCalled();
    expect(Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!.set).toBe(oldSrc);
    expect(globalThis.Audio).toBe(oldAudio);
  });
});
