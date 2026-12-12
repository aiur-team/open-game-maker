import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  request: vi.fn(),
  close: vi.fn(),
  load: vi.fn(),
  loadInline: vi.fn(),
  disposeLoader: vi.fn(),
  verify: vi.fn(),
  createClient: vi.fn(),
  createFetch: vi.fn(),
  createLoader: vi.fn(),
  hooks: vi.fn(),
  installWorkers: vi.fn(),
  disposeWorkers: vi.fn(),
}));
vi.mock('./asset-client.js', () => ({ createAssetClient: mocks.createClient }));
vi.mock('./asset-fetch.js', () => ({ createAssetFetch: mocks.createFetch }));
vi.mock('./native-module-loader.js', () => ({ createNativeModuleLoader: mocks.createLoader }));
vi.mock('./module-source.js', () => ({ createModuleHooks: mocks.hooks, verifyIntegrity: mocks.verify }));
vi.mock('./asset-worker.js', () => ({ installAssetWorkers: mocks.installWorkers }));

import { startFrameRuntime } from './frame-runtime.js';

const root = 'https://games.example.test/r/game/build/';
const encode = (value: string) => new TextEncoder().encode(value).buffer;
const port = {} as MessagePort;
const options = { port, gameId: 'game', buildId: 'build', rootUrl: root, nonce: 'nonce' };
let originalFetch: typeof fetch;
let originalRoot: HTMLElement;
let originalLocation: string;

beforeEach(() => {
  vi.clearAllMocks();
  originalRoot = document.documentElement.cloneNode(true) as HTMLElement;
  originalFetch = globalThis.fetch;
  originalLocation = window.location.href;
  mocks.createClient.mockReturnValue({ read: mocks.read, request: mocks.request, close: mocks.close });
  mocks.createFetch.mockReturnValue(vi.fn());
  mocks.createLoader.mockReturnValue({
    execute: mocks.load,
    executeInline: mocks.loadInline,
    dispose: mocks.disposeLoader,
  });
  mocks.hooks.mockReturnValue({});
  mocks.installWorkers.mockReturnValue({ dispose: mocks.disposeWorkers });
  mocks.verify.mockResolvedValue(undefined);
  mocks.load.mockResolvedValue({});
  mocks.loadInline.mockResolvedValue({});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  document.replaceChild(originalRoot, document.documentElement);
  history.replaceState(null, '', originalLocation);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('experimental frame runtime', () => {
  it('starts scripts without waiting for a slow media download', async () => {
    mocks.read.mockResolvedValueOnce(
      encode('<video preload="none" src="movie.mp4"></video><script>window.ready = true</script>'),
    );
    mocks.request.mockImplementation(() => new Promise(() => undefined));
    const runtime = await startFrameRuntime(options);
    expect(mocks.request).toHaveBeenCalledWith('movie.mp4', expect.objectContaining({ method: 'GET' }));
    runtime.dispose();
  });

  it('starts controls-enabled media asynchronously so native controls can play it', async () => {
    mocks.read.mockResolvedValueOnce(encode('<video controls preload="none" src="movie.mp4"></video>'));
    mocks.request.mockImplementation(() => new Promise(() => undefined));
    const runtime = await startFrameRuntime(options);
    expect(mocks.request).toHaveBeenCalledWith('movie.mp4', expect.objectContaining({ method: 'GET' }));
    runtime.dispose();
  });

  it('executes scripts before eager images arrive but delays the load event until they settle', async () => {
    mocks.read.mockResolvedValueOnce(encode('<img src="cover.png"><script>window.ready = true</script>'));
    let finish!: (result: { status: number; headers: Record<string, string>; body: ArrayBuffer }) => void;
    mocks.request.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:image');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const events: string[] = [];
    const replace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      if (nodes[0] instanceof HTMLScriptElement) events.push('script');
      replace.apply(this, nodes);
    });
    const onLoad = () => events.push('load');
    window.addEventListener('load', onLoad);
    try {
      const started = startFrameRuntime(options);
      await vi.waitFor(() => expect(events).toContain('script'));
      expect(events).not.toContain('load');
      finish({ status: 200, headers: { 'x-ogm-asset-content-type': 'image/png' }, body: encode('image') });
      const runtime = await started;
      expect(events).toEqual(['script', 'load']);
      runtime.dispose();
    } finally {
      window.removeEventListener('load', onLoad);
    }
  });
  it('restores the native clone method after disposing both HTML and image adapters', async () => {
    const clone = Node.prototype.cloneNode;
    const importNode = Document.prototype.importNode;
    mocks.read.mockResolvedValueOnce(encode('<p>safe</p>'));
    const runtime = await startFrameRuntime(options);
    expect(Node.prototype.cloneNode).not.toBe(clone);
    runtime.dispose();
    expect(Node.prototype.cloneNode).toBe(clone);
    expect(Document.prototype.importNode).toBe(importNode);
  });

  it('installs the worker adapter before game scripts and disposes it with the frame', async () => {
    vi.stubGlobal('Worker', class {});
    mocks.read.mockResolvedValueOnce(encode('<script>window.test = true</script>'));
    const replace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      expect(mocks.installWorkers).toHaveBeenCalledOnce();
      replace.apply(this, nodes);
    });
    const runtime = await startFrameRuntime(options);
    expect(mocks.installWorkers).toHaveBeenCalledWith(root, mocks.createClient.mock.results[0]!.value);
    runtime.dispose();
    expect(mocks.disposeWorkers).toHaveBeenCalledOnce();
  });

  it.each([
    ['', 'index.html'],
    ['?frameObserver=2&entryAudio=hold&token=secret', 'index.html?frameObserver=2&entryAudio=hold'],
    ['?entryAudio=hold', 'index.html?entryAudio=hold'],
    ['?frameObserver=1&entryAudio=play&other=x', 'index.html'],
    ['?frameObserver=1&frameObserver=2&entryAudio=hold', 'index.html?entryAudio=hold'],
  ])('passes only supported document options from %s', async (search, expected) => {
    history.replaceState(null, '', `${window.location.pathname}${search}`);
    mocks.read.mockResolvedValueOnce(encode('<p>safe</p>'));
    const runtime = await startFrameRuntime(options);
    expect(mocks.read).toHaveBeenCalledWith(expected, 4 * 1024 * 1024);
    runtime.dispose();
  });

  it('reads a document through the port, installs safe markup and executes classics before deferred modules', async () => {
    const events: string[] = [];
    const html = `<!doctype html><html><head><script type="module" src="./entry.js" integrity="sha256-test"></script></head><body><canvas id="game"></canvas><script>window.ready = true</script><script src="./classic.js?variant=1"></script></body></html>`;
    mocks.read.mockImplementation(async (path: string) => {
      events.push(`read:${path}`);
      if (path === 'index.html') return encode(html);
      if (path === 'classic.js') return encode('window.classic = true');
      throw new Error('unknown resource');
    });
    mocks.load.mockImplementation(async (url: string) => {
      events.push(`module:${url}`);
    });
    const originalReplace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      originalReplace.apply(this, nodes);
      const node = nodes[0];
      if (node instanceof HTMLScriptElement) {
        events.push(node.src ? 'classic:external' : 'classic:inline');
        if (node.src) queueMicrotask(() => node.dispatchEvent(new Event('load')));
      }
    });
    const makeUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:classic');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    document.addEventListener('DOMContentLoaded', () => events.push('DOMContentLoaded'), { once: true });
    window.addEventListener('load', () => events.push('load'), { once: true });
    const runtime = await startFrameRuntime(options);
    expect(mocks.createClient).toHaveBeenCalledWith(port);
    expect(mocks.read).toHaveBeenCalledWith('index.html', 4 * 1024 * 1024);
    expect(document.getElementById('game')).not.toBeNull();
    expect(events).toEqual([
      'read:index.html',
      'classic:inline',
      'read:classic.js',
      'classic:external',
      `module:${root}entry.js`,
      'DOMContentLoaded',
      'load',
    ]);
    expect(new TextDecoder().decode(mocks.verify.mock.calls[0]![0])).toBe('window.classic = true');
    expect(mocks.verify.mock.calls[0]![1]).toBe('');
    expect(mocks.createLoader.mock.calls[0]![0].integrity).toEqual({ [`${root}entry.js`]: 'sha256-test' });
    expect(makeUrl).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(mocks.createFetch.mock.results[0]!.value);
    runtime.dispose();
    runtime.dispose();
    expect(revoke).toHaveBeenCalledWith('blob:classic');
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.disposeLoader).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it('keeps defer classics and modules in source order and lets DOMContentLoaded pass slow async scripts', async () => {
    const events: string[] = [];
    const html = [
      '<script type="module" src="first.js"></script>',
      '<script defer src="defer.js"></script>',
      '<script async src="broken.js"></script>',
      '<script async defer src="async.js"></script>',
      '<script type="module" src="last.js"></script>',
      '<script type="module" src="async-module.js" async></script>',
      '<script>window.ready = true</script>',
    ].join('');
    let finishAsync!: (result: ArrayBuffer) => void;
    mocks.read.mockImplementation(async (path: string) => {
      if (path === 'index.html') return encode(html);
      if (path === 'broken.js') throw new Error('optional script unavailable');
      if (path === 'async.js') return new Promise((resolve) => (finishAsync = resolve));
      return encode(path);
    });
    mocks.load.mockImplementation(async (url: string, settings?: { async: boolean }) => {
      events.push(settings?.async ? 'module:async' : `module:${url.split('/').at(-1)}`);
    });
    const originalReplace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      originalReplace.apply(this, nodes);
      const node = nodes[0];
      if (node instanceof HTMLScriptElement) {
        events.push(node.async ? 'classic:async' : node.defer ? 'classic:defer' : 'classic:inline');
        if (node.src) queueMicrotask(() => node.dispatchEvent(new Event('load')));
      }
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:classic');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const onDom = () => events.push('DOMContentLoaded');
    const onLoad = () => events.push('load');
    document.addEventListener('DOMContentLoaded', onDom);
    window.addEventListener('load', onLoad);
    try {
      const started = startFrameRuntime(options);
      void started.catch(() => undefined);
      await vi.waitFor(() => expect(events).toContain('DOMContentLoaded'));
      expect(events.slice(0, 4)).toEqual(['classic:inline', 'module:first.js', 'classic:defer', 'module:last.js']);
      expect(events).not.toContain('load');
      finishAsync(encode('async.js'));
      const runtime = await started;
      expect(events).toContain('module:async');
      expect(events.slice(-2)).toEqual(['classic:async', 'load']);
      runtime.dispose();
    } finally {
      document.removeEventListener('DOMContentLoaded', onDom);
      window.removeEventListener('load', onLoad);
    }
  });

  it('rejects unsupported markup before attaching or executing anything', async () => {
    mocks.read.mockResolvedValueOnce(encode('<img src="/secret">'));
    await expect(startFrameRuntime(options)).rejects.toThrow();
    expect(document.documentElement).not.toBeNull();
    expect(mocks.createLoader).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('loads an inline module with the original document URL', async () => {
    mocks.read.mockResolvedValueOnce(encode('<script type="module">export const n=1</script>'));
    const runtime = await startFrameRuntime(options);
    expect(mocks.loadInline).toHaveBeenCalledWith('export const n=1', location.href, undefined);
    runtime.dispose();
  });

  it('exposes loading, interactive and complete during reconstructed document events', async () => {
    const originalReadyState = Object.getOwnPropertyDescriptor(document, 'readyState');
    const events: string[] = [];
    mocks.read.mockResolvedValueOnce(
      encode('<script>window.example = true</script><script type="module">export {}</script>'),
    );
    const replace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      if (nodes[0] instanceof HTMLScriptElement) events.push(`classic:${document.readyState}`);
      replace.apply(this, nodes);
    });
    mocks.loadInline.mockImplementation(async () => void events.push(`module:${document.readyState}`));
    const onChange = () => events.push(`change:${document.readyState}`);
    const onDom = () => events.push(`dom:${document.readyState}`);
    const onLoad = () => events.push(`load:${document.readyState}`);
    document.addEventListener('readystatechange', onChange);
    document.addEventListener('DOMContentLoaded', onDom);
    window.addEventListener('load', onLoad);
    try {
      const runtime = await startFrameRuntime(options);
      expect(events).toEqual([
        'classic:loading',
        'change:interactive',
        'module:interactive',
        'dom:interactive',
        'change:complete',
        'load:complete',
      ]);
      runtime.dispose();
      expect(Object.getOwnPropertyDescriptor(document, 'readyState')).toEqual(originalReadyState);
    } finally {
      document.removeEventListener('readystatechange', onChange);
      document.removeEventListener('DOMContentLoaded', onDom);
      window.removeEventListener('load', onLoad);
    }
  });

  it('cleans up on verification failure and does not execute a failed script', async () => {
    mocks.read.mockImplementation(async (path: string) =>
      encode(path === 'index.html' ? '<script src="a.js" integrity="sha256-bad"></script>' : 'bad'),
    );
    mocks.verify.mockRejectedValueOnce(new Error('integrity mismatch'));
    const makeUrl = vi.spyOn(URL, 'createObjectURL');
    await expect(startFrameRuntime(options)).rejects.toThrow('integrity mismatch');
    expect(makeUrl).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.disposeLoader).toHaveBeenCalledOnce();
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it('fails rather than hanging if a prior script removes a later marker', async () => {
    mocks.read.mockResolvedValueOnce(encode('<script>window.first = true</script><script src="later.js"></script>'));
    const originalReplace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      originalReplace.apply(this, nodes);
      const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_COMMENT);
      if (walker.nextNode()) walker.currentNode.parentNode?.removeChild(walker.currentNode);
    });
    await expect(startFrameRuntime(options)).rejects.toThrow('script marker removed');
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('rejects too many classic scripts before attaching the document', async () => {
    mocks.read.mockResolvedValueOnce(encode('<script></script>'.repeat(257)));
    const originalElement = document.documentElement;
    await expect(startFrameRuntime(options)).rejects.toThrow('too many classic scripts');
    expect(document.documentElement).toBe(originalElement);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('limits cumulative classic bytes, passing the remaining budget to the reader', async () => {
    const size = 16 * 1024 * 1024;
    const bytes = new ArrayBuffer(size);
    const html = `<script>;</script>${Array.from({ length: 4 }, (_, index) => `<script src="a${index}.js"></script>`).join('')}`;
    mocks.read.mockImplementation(async (path: string) => (path === 'index.html' ? encode(html) : bytes));
    const originalReplace = Comment.prototype.replaceWith;
    vi.spyOn(Comment.prototype, 'replaceWith').mockImplementation(function (this: Comment, ...nodes) {
      originalReplace.apply(this, nodes);
      const node = nodes[0];
      if (node instanceof HTMLScriptElement && node.src) queueMicrotask(() => node.dispatchEvent(new Event('load')));
    });
    vi.stubGlobal('Blob', class {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:large');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await expect(startFrameRuntime(options)).rejects.toThrow('classic script byte limit exceeded');
    expect(mocks.read.mock.calls.slice(1).map(([, limit]) => limit)).toEqual([size, size, size, size - 1]);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it('prepares linked CSS, shared blobs and media before attaching and revokes them on disposal', async () => {
    const shared = `${'a'.repeat(64)}.png`;
    const html = `<link rel="modulepreload" href="./vendor.js"><link rel="stylesheet" href="./main.css" media="screen" integrity="sha256-style"><img src="./cover.png"><video src="./movie.mp4" poster="/a/${shared}"></video>`;
    const files: Record<string, { text: string; type: string }> = {
      'main.css': { text: `@import "./nested.css"; body{background:url(/a/${shared})}`, type: 'text/css' },
      'nested.css': { text: 'body{color:red}', type: 'text/css' },
      [`a/${shared}`]: { text: 'image', type: 'image/png' },
      'cover.png': { text: 'cover', type: 'image/png' },
      'movie.mp4': { text: 'video', type: 'video/mp4' },
    };
    mocks.read.mockResolvedValueOnce(encode(html));
    const originalRoot = document.documentElement;
    mocks.request.mockImplementation(async (path: string, requestOptions: { maximumBytes: number }) => {
      expect(document.documentElement).toBe(originalRoot);
      expect(requestOptions.maximumBytes).toBeGreaterThan(0);
      const file = files[path];
      if (!file) throw new Error(`unexpected ${path}`);
      return { status: 200, headers: { 'x-ogm-asset-content-type': file.type }, body: encode(file.text) };
    });
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:resource-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const replace = Document.prototype.replaceChild;
    vi.spyOn(Document.prototype, 'replaceChild').mockImplementation(function (this: Document, node, old) {
      const result = replace.call(this, node, old);
      if (this === document)
        queueMicrotask(() =>
          document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => link.dispatchEvent(new Event('load'))),
        );
      return result;
    });
    const runtime = await startFrameRuntime(options);
    expect(mocks.request.mock.calls.map(([path]) => path)).toEqual([
      'main.css',
      'nested.css',
      `a/${shared}`,
      'cover.png',
      'movie.mp4',
      `a/${shared}`,
    ]);
    expect(mocks.verify.mock.calls.some(([, integrity]) => integrity === 'sha256-style')).toBe(true);
    expect(document.querySelector('link[rel="modulepreload"]')).toBeNull();
    expect(document.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toMatch(/^blob:/u);
    expect(document.querySelector('link[rel="stylesheet"]')?.getAttribute('media')).toBe('screen');
    expect(document.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/u);
    expect(document.querySelector('video')?.getAttribute('src')).toMatch(/^blob:/u);
    expect(document.querySelector('video')?.getAttribute('poster')).toMatch(/^blob:/u);
    expect(document.documentElement.innerHTML).not.toContain('games.example.test');
    expect(create.mock.calls.some(([blob]) => blob instanceof Blob && blob.type === 'video/mp4')).toBe(true);
    expect(create.mock.calls.some(([blob]) => blob instanceof Blob && blob.type === 'image/png')).toBe(true);
    runtime.dispose();
    expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
  });

  it('loads inline style images through the port before attaching the document', async () => {
    mocks.read.mockResolvedValueOnce(
      encode(`<style>body{background:url('scene.png')}</style><div style="background:url('café scene.png')"></div>`),
    );
    const originalRoot = document.documentElement;
    mocks.request.mockImplementation(async (path: string) => {
      expect(document.documentElement).toBe(originalRoot);
      return { status: 200, headers: { 'x-ogm-asset-content-type': 'image/png' }, body: encode(path) };
    });
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:inline-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const runtime = await startFrameRuntime(options);
    expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['scene.png', 'caf%C3%A9%20scene.png']);
    expect(document.querySelector('style')?.textContent).toContain('blob:inline-');
    expect(document.querySelector('div')?.getAttribute('style')).toContain('blob:inline-');
    runtime.dispose();
    expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
  });

  it('preserves CSS variables when a stylesheet also loads an authenticated image', async () => {
    mocks.read.mockResolvedValueOnce(
      encode('<style>:root{--accent:red}p{color:var(--accent);background:url(scene.png)}</style>'),
    );
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { 'x-ogm-asset-content-type': 'image/png' },
      body: encode('image'),
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mixed');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const runtime = await startFrameRuntime(options);
    expect(document.querySelector('style')?.textContent).toContain('var(--accent)');
    expect(document.querySelector('style')?.textContent).toContain('blob:mixed');
    expect(mocks.request).toHaveBeenCalledWith('scene.png', expect.anything());
    runtime.dispose();
  });

  it('loads an inline stylesheet import and resolves its images relative to the imported sheet', async () => {
    mocks.read.mockResolvedValueOnce(
      encode('<style>@import "css/layout.css" layer(game) supports(display: grid) screen;</style>'),
    );
    mocks.request.mockImplementation(async (path: string) =>
      path === 'css/layout.css'
        ? {
            status: 200,
            headers: { 'x-ogm-asset-content-type': 'text/css' },
            body: encode('p{background:url(scene.png)}'),
          }
        : { status: 200, headers: { 'x-ogm-asset-content-type': 'image/png' }, body: encode('image') },
    );
    vi.stubGlobal('Blob', NodeBlob);
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:scene')
      .mockReturnValueOnce('blob:layout')
      .mockReturnValueOnce('blob:inline');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const runtime = await startFrameRuntime(options);
    try {
      expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['css/layout.css', 'css/scene.png']);
      expect(document.querySelector('style')?.textContent).toContain('blob:layout');
      expect(document.querySelector('style')?.textContent).toContain('layer(game) supports(display:grid) screen');
      expect(await (create.mock.calls[1]![0] as NodeBlob).text()).toContain('url(blob:scene)');
    } finally {
      runtime.dispose();
    }
  });

  it('starts the game when an inline stylesheet references a missing font', async () => {
    mocks.read.mockResolvedValueOnce(
      encode(
        '<style>@font-face{font-family:Game;src:url(missing.woff2),url(game.woff)}</style><script type="module" src="entry.js"></script>',
      ),
    );
    mocks.request.mockImplementation(async (path: string) =>
      path === 'missing.woff2'
        ? { status: 404, headers: {}, body: new ArrayBuffer(0) }
        : { status: 200, headers: { 'x-ogm-asset-content-type': 'font/woff' }, body: encode('font') },
    );
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:missing-font')
      .mockReturnValueOnce('blob:fallback-font')
      .mockReturnValueOnce('blob:stylesheet');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const runtime = await startFrameRuntime(options);
    try {
      expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['missing.woff2', 'game.woff']);
      expect(mocks.load).toHaveBeenCalledWith(`${root}entry.js`, undefined);
      expect(document.querySelector('style')?.textContent).toContain('url(blob:missing-font),url(blob:fallback-font)');
      expect((create.mock.calls[0]![0] as Blob).size).toBe(0);
    } finally {
      runtime.dispose();
    }
    expect(revoke).toHaveBeenCalledWith('blob:missing-font');
  });

  it('shares dynamic style assets across retained repeated panels', async () => {
    mocks.read.mockResolvedValueOnce(encode('<div id="panel"></div>'));
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { 'x-ogm-asset-content-type': 'image/png' },
      body: encode('image'),
    });
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:dynamic-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const runtime = await startFrameRuntime(options);
    const panel = document.getElementById('panel')!;
    const retained: Element[] = [];
    for (let index = 0; index < 5; index += 1) {
      panel.innerHTML = '<div style="background:url(scene.png)"></div>';
      const item = panel.firstElementChild!;
      retained.push(item);
      await vi.waitFor(() => expect(item.getAttribute('style')).toContain('blob:dynamic-'));
    }
    expect(retained).toHaveLength(5);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    runtime.dispose();
    expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
  });

  it('routes a script-created stylesheet and its imports through the asset port', async () => {
    mocks.read.mockResolvedValueOnce(encode('<p>safe</p>'));
    vi.stubGlobal('Blob', NodeBlob);
    const files: Record<string, [string, string]> = {
      'runtime/data/emulator.css': ['text/css', '@import "layout.css";'],
      'runtime/data/layout.css': ['text/css', 'body{background:url("scene.png")}'],
      'runtime/data/scene.png': ['image/png', 'image'],
    };
    mocks.request.mockImplementation(async (path: string) => {
      const [contentType, body] = files[path]!;
      return { status: 200, headers: { 'x-ogm-asset-content-type': contentType }, body: encode(body) };
    });
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:scene')
      .mockReturnValueOnce('blob:layout')
      .mockReturnValueOnce('blob:stylesheet');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const runtime = await startFrameRuntime(options);
    try {
      const url = `${root}runtime/data/emulator.css`;
      const link = document.createElement('link');
      const onload = vi.fn();
      link.rel = 'stylesheet';
      link.media = 'screen';
      link.href = url;
      link.setAttribute('integrity', 'sha256-style');
      link.onload = onload;
      document.head.appendChild(link);

      expect(link.getAttribute('href')).toBeNull();
      await vi.waitFor(() => expect(link.getAttribute('href')).toBe('blob:stylesheet'));
      expect(link.href).toBe(url);
      expect(link.media).toBe('screen');
      expect(link.getAttribute('integrity')).toBeNull();
      expect(mocks.verify).toHaveBeenCalledWith(encode('@import "layout.css";'), 'sha256-style');
      expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(Object.keys(files));
      expect(await (create.mock.calls[1]![0] as NodeBlob).text()).toContain('url(blob:scene)');
      expect(await (create.mock.calls[2]![0] as NodeBlob).text()).toContain('blob:layout');
      expect(onload).not.toHaveBeenCalled();
      link.dispatchEvent(new Event('load'));
      expect(onload).toHaveBeenCalledOnce();

      const clone = link.cloneNode() as HTMLLinkElement;
      link.removeAttribute('href');
      expect(clone.getAttribute('href')).toBe('blob:stylesheet');
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
    expect(revoke.mock.calls.flat()).toEqual(['blob:scene', 'blob:layout', 'blob:stylesheet']);
  });

  it('reports stylesheet request failures without intercepting other or native blob links', async () => {
    mocks.read.mockResolvedValueOnce(encode('<p>safe</p>'));
    mocks.request.mockResolvedValue({ status: 404, headers: {}, body: new ArrayBuffer(0) });
    const runtime = await startFrameRuntime(options);
    try {
      const icon = document.createElement('link');
      icon.rel = 'icon';
      icon.href = `${root}icon.png`;
      expect(icon.getAttribute('href')).toBe(`${root}icon.png`);

      const native = document.createElement('link');
      native.setAttribute('href', 'blob:native');
      native.setAttribute('rel', 'stylesheet');
      expect(native.getAttribute('href')).toBe('blob:native');

      const missing = document.createElement('link');
      const onerror = vi.fn();
      missing.onerror = onerror;
      missing.setAttribute('href', `${root}missing.css`);
      missing.setAttribute('rel', 'stylesheet');
      document.head.append(icon, native, missing);

      expect(missing.getAttribute('href')).toBeNull();
      await vi.waitFor(() => expect(onerror).toHaveBeenCalledOnce());
      expect(mocks.request.mock.calls.map(([path]) => path)).toEqual(['missing.css']);
    } finally {
      runtime.dispose();
    }
  });

  it('does not install a stylesheet response after the link is reassigned', async () => {
    mocks.read.mockResolvedValueOnce(encode('<p>safe</p>'));
    let resolve!: (value: { status: number; headers: Record<string, string>; body: ArrayBuffer }) => void;
    mocks.request.mockImplementation(() => new Promise((finish) => (resolve = finish)));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stale');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const runtime = await startFrameRuntime(options);
    try {
      const link = document.createElement('link');
      const onerror = vi.fn();
      link.onerror = onerror;
      link.rel = 'stylesheet';
      link.href = `${root}slow.css`;
      document.head.append(link);
      await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledOnce());

      link.href = 'blob:native';
      expect(mocks.request.mock.calls[0]![1].signal.aborted).toBe(true);
      resolve({ status: 200, headers: { 'x-ogm-asset-content-type': 'text/css' }, body: encode('p{color:red}') });
      await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:stale'));
      expect(link.href).toBe('blob:native');
      expect(onerror).not.toHaveBeenCalled();
    } finally {
      runtime.dispose();
    }
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:stale');
  });

  it('continues cleanup if a loader, client, or individual blob cleanup throws', async () => {
    mocks.read.mockResolvedValueOnce(encode('<img src="./one.png"><img src="./two.png">'));
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { 'x-ogm-asset-content-type': 'image/png' },
      body: encode('image'),
    });
    let count = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:cleanup-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementationOnce(() => {
      throw new Error('first revoke failed');
    });
    const runtime = await startFrameRuntime(options);
    mocks.disposeLoader.mockImplementationOnce(() => {
      throw new Error('loader cleanup failed');
    });
    mocks.close.mockImplementationOnce(() => {
      throw new Error('client cleanup failed');
    });
    expect(() => runtime.dispose()).not.toThrow();
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:cleanup-0');
    expect(revoke).toHaveBeenCalledWith('blob:cleanup-1');
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it('releases prepared assets when an attached stylesheet fails to load', async () => {
    mocks.read.mockResolvedValueOnce(encode('<img src="./cover.png"><link rel="stylesheet" href="./main.css">'));
    mocks.request.mockImplementation(async (path: string) => ({
      status: 200,
      headers: { 'x-ogm-asset-content-type': path.endsWith('.css') ? 'text/css' : 'image/png' },
      body: encode('body{color:red}'),
    }));
    let count = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:failed-${count++}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const replace = Document.prototype.replaceChild;
    vi.spyOn(Document.prototype, 'replaceChild').mockImplementation(function (this: Document, node, old) {
      const result = replace.call(this, node, old);
      if (this === document)
        queueMicrotask(() => document.querySelector('link[rel="stylesheet"]')?.dispatchEvent(new Event('error')));
      return result;
    });
    await expect(startFrameRuntime(options)).rejects.toThrow('stylesheet failed');
    expect(revoke).toHaveBeenCalledTimes(create.mock.calls.length);
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it('observes a stylesheet load fired while the document is attached', async () => {
    mocks.read.mockResolvedValueOnce(encode('<link rel="stylesheet" href="./main.css">'));
    mocks.request.mockResolvedValue({
      status: 200,
      headers: { 'x-ogm-asset-content-type': 'text/css' },
      body: encode('body{color:red}'),
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:style');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const replace = Document.prototype.replaceChild;
    vi.spyOn(Document.prototype, 'replaceChild').mockImplementation(function (this: Document, node, old) {
      const result = replace.call(this, node, old);
      if (this === document) document.querySelector('link[rel="stylesheet"]')?.dispatchEvent(new Event('load'));
      return result;
    });
    const runtime = await startFrameRuntime(options);
    runtime.dispose();
  });

  it('rejects integrity-bearing preloads and cleans up resources when stylesheet integrity fails', async () => {
    const originalRoot = document.documentElement;
    mocks.read.mockResolvedValueOnce(encode('<link rel="modulepreload" href="./vendor.js" integrity="sha256-test">'));
    await expect(startFrameRuntime(options)).rejects.toThrow('preload integrity');
    expect(document.documentElement).toBe(originalRoot);
    expect(mocks.request).not.toHaveBeenCalled();

    mocks.read.mockResolvedValueOnce(
      encode('<img src="./cover.png"><link rel="stylesheet" href="./main.css" integrity="sha256-bad">'),
    );
    mocks.request.mockImplementation(async (path: string) => ({
      status: 200,
      headers: { 'x-ogm-asset-content-type': path.endsWith('.css') ? 'text/css' : 'image/png' },
      body: encode('body{color:red}'),
    }));
    mocks.verify.mockRejectedValueOnce(new Error('integrity mismatch'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cover');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    await expect(startFrameRuntime(options)).rejects.toThrow('integrity mismatch');
    expect(document.documentElement).toBe(originalRoot);
    expect(revoke).not.toHaveBeenCalled();
    expect(mocks.request.mock.calls.map(([path]) => path)).not.toContain('cover.png');
  });
});
