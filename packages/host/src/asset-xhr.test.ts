import { afterEach, expect, it, vi } from 'vitest';
import { installAssetXhr } from './asset-xhr.js';

const root = 'https://games.example.test/frame/game/build/';
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reports the asynchronous GET lifecycle, response headers and progress', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response('hello', { status: 200, headers: { 'content-type': 'text/plain', 'content-length': '5' } }),
    );
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  const events: string[] = [];
  const states: number[] = [];
  xhr.onreadystatechange = () => states.push(xhr.readyState);
  for (const type of ['loadstart', 'progress', 'load', 'loadend']) xhr.addEventListener(type, () => events.push(type));
  xhr.open('GET', './file.txt');
  xhr.send();
  await vi.waitFor(() => expect(events).toContain('loadend'));
  expect(fetch).toHaveBeenCalledWith(
    `${root}file.txt`,
    expect.objectContaining({ method: 'GET', signal: expect.any(AbortSignal) }),
  );
  expect(states).toEqual([1, 2, 3, 4]);
  expect(events).toEqual(['loadstart', 'progress', 'load', 'loadend']);
  expect(xhr.status).toBe(200);
  expect(xhr.response).toBe('hello');
  expect(xhr.responseText).toBe('hello');
  expect(xhr.responseURL).toBe(`${root}file.txt`);
  expect(xhr.getResponseHeader('Content-Type')).toBe('text/plain');
  expect(xhr.getAllResponseHeaders()).toContain('content-type: text/plain\r\n');
});

it('exposes text already received when progress and LOADING handlers run', async () => {
  cleanup = installAssetXhr(root, vi.fn().mockResolvedValue(new Response('partial'))).dispose;
  const xhr = new XMLHttpRequest();
  let seen = '';
  xhr.onprogress = () => {
    seen = xhr.responseText;
  };
  xhr.open('GET', 'text');
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  expect(seen).toBe('partial');
});

it('reports handler exceptions without interrupting the request lifecycle', async () => {
  const reportError = vi.fn();
  vi.stubGlobal('reportError', reportError);
  cleanup = installAssetXhr(root, vi.fn().mockResolvedValue(new Response('ok'))).dispose;
  const xhr = new XMLHttpRequest();
  const onload = vi.fn();
  const loadError = new Error('loadstart failed');
  const progressError = new Error('progress failed');
  xhr.onloadstart = () => {
    throw loadError;
  };
  xhr.onprogress = () => {
    throw progressError;
  };
  xhr.onload = onload;
  xhr.open('GET', 'text');
  expect(() => xhr.send()).not.toThrow();
  await vi.waitFor(() => expect(onload).toHaveBeenCalledOnce());
  expect(xhr.responseText).toBe('ok');
  expect(reportError.mock.calls).toEqual([[loadError], [progressError]]);
});

it('dispatches property handlers with the request as current target at their registration position', async () => {
  cleanup = installAssetXhr(root, vi.fn().mockResolvedValue(new Response('ok'))).dispose;
  const xhr = new XMLHttpRequest();
  const calls: string[] = [];
  let currentTarget: EventTarget | null = null;
  xhr.addEventListener('load', () => calls.push('before'));
  const replaced = vi.fn();
  xhr.onload = replaced;
  xhr.addEventListener('load', () => calls.push('after'));
  xhr.onload = (event) => {
    currentTarget = event.currentTarget;
    calls.push('property');
  };
  xhr.open('GET', 'text');
  xhr.send();

  await vi.waitFor(() => expect(calls).toContain('after'));
  expect(calls).toEqual(['before', 'property', 'after']);
  expect(currentTarget).toBe(xhr);
  expect(replaced).not.toHaveBeenCalled();
});

it('queues reads against an aggregate budget and releases a finalized binary response', async () => {
  let finalize!: () => void;
  class FakeFinalizer {
    constructor(private readonly callback: (held: unknown) => void) {}
    register(_target: object, held: unknown) {
      finalize = () => this.callback(held);
    }
    unregister() {
      return true;
    }
  }
  vi.stubGlobal('FinalizationRegistry', FakeFinalizer);
  const fetch = vi.fn().mockResolvedValue(new Response('abcd'));
  cleanup = installAssetXhr(root, fetch, { maxResponseBytes: 4, maxTotalBytes: 16 }).dispose;
  const first = new XMLHttpRequest();
  first.open('GET', 'a');
  first.responseType = 'arraybuffer';
  first.send();
  await vi.waitFor(() => expect(first.readyState).toBe(4));
  const second = new XMLHttpRequest();
  second.open('GET', 'b');
  second.send();
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledOnce();
  finalize();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
});

it('retains the XML document budget after an XHR is reopened until the document is finalized', async () => {
  const registrations: Array<{ target: object; finalize: () => void }> = [];
  class FakeFinalizer {
    constructor(private readonly callback: (held: unknown) => void) {}
    register(target: object, held: unknown) {
      registrations.push({ target, finalize: () => this.callback(held) });
    }
    unregister() {
      return true;
    }
  }
  vi.stubGlobal('FinalizationRegistry', FakeFinalizer);
  const fetch = vi
    .fn()
    .mockImplementation(async () => new Response('<x/>', { headers: { 'content-type': 'application/xml' } }));
  cleanup = installAssetXhr(root, fetch, { maxResponseBytes: 18, maxTotalBytes: 72 }).dispose;
  const first = new XMLHttpRequest();
  first.open('GET', 'first.xml');
  first.send();
  await vi.waitFor(() => expect(first.readyState).toBe(4));
  const document = first.responseXML;
  expect(document?.documentElement.tagName).toBe('x');
  first.open('GET', 'next.xml');
  const next = new XMLHttpRequest();
  next.open('GET', 'other.xml');
  next.send();
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledOnce();
  const documentRegistration = registrations.find((entry) => entry.target === document);
  expect(documentRegistration).toBeDefined();
  documentRegistration!.finalize();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
});

it('aborts a queued XHR without starting a fetch', async () => {
  let finish!: (value: Response) => void;
  const fetch = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => (finish = resolve)));
  cleanup = installAssetXhr(root, fetch, { maxResponseBytes: 4, maxTotalBytes: 16 }).dispose;
  const first = new XMLHttpRequest();
  first.open('GET', 'a');
  first.send();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  const second = new XMLHttpRequest();
  const onAbort = vi.fn();
  second.onabort = onAbort;
  second.open('GET', 'b');
  second.send();
  second.abort();
  expect(onAbort).toHaveBeenCalledOnce();
  finish(new Response('abcd'));
  await vi.waitFor(() => expect(first.readyState).toBe(4));
  expect(fetch).toHaveBeenCalledOnce();
});

it('fails a small queued read in bounded time when a retained response exhausts admission', async () => {
  vi.useFakeTimers();
  try {
    const fetch = vi.fn().mockImplementation(async () => new Response('abcd'));
    cleanup = installAssetXhr(root, fetch, { maxResponseBytes: 4, maxTotalBytes: 16 }).dispose;
    const first = new XMLHttpRequest();
    const firstLoaded = new Promise<void>((resolve) => {
      first.onload = () => resolve();
    });
    first.open('GET', 'large');
    first.responseType = 'arraybuffer';
    first.send();
    await firstLoaded;
    expect(first.response.byteLength).toBe(4);
    const second = new XMLHttpRequest();
    const failed = vi.fn();
    second.onerror = failed;
    second.open('GET', 'small');
    expect(second.timeout).toBe(0);
    second.send();
    expect(fetch).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(failed).toHaveBeenCalledOnce();
    expect(second.status).toBe(0);
    expect(fetch).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('lets a queued read wait for an active slow transfer while keeping a bounded queue deadline', async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: Response) => void;
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValue(new Response(null));
    cleanup = installAssetXhr(root, fetch, { maxResponseBytes: 4, maxTotalBytes: 16 }).dispose;
    const first = new XMLHttpRequest();
    first.open('GET', 'slow');
    first.send();
    const second = new XMLHttpRequest();
    const failed = vi.fn();
    second.onerror = failed;
    second.open('GET', 'queued');
    second.send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(failed).not.toHaveBeenCalled();
    finish(new Response(null));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('still bounds queue admission when the active transfer never finishes', async () => {
  vi.useFakeTimers();
  try {
    cleanup = installAssetXhr(
      root,
      vi.fn(() => new Promise<Response>(() => undefined)),
      {
        maxResponseBytes: 4,
        maxTotalBytes: 16,
      },
    ).dispose;
    const first = new XMLHttpRequest();
    first.open('GET', 'stalled');
    first.send();
    const second = new XMLHttpRequest();
    const failed = vi.fn();
    second.onerror = failed;
    second.open('GET', 'queued');
    second.send();
    await vi.advanceTimersByTimeAsync(299_999);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('extends the admission deadline when the active authenticated transfer progresses', async () => {
  vi.useFakeTimers();
  try {
    const progress = new WeakMap<AbortSignal, () => void>();
    let activeSignal!: AbortSignal;
    const fetch = vi.fn((_url: string, init: RequestInit) => {
      activeSignal = init.signal!;
      return new Promise<Response>(() => undefined);
    });
    cleanup = installAssetXhr(
      root,
      fetch as typeof globalThis.fetch,
      { maxResponseBytes: 4, maxTotalBytes: 16 },
      progress,
    ).dispose;
    const first = new XMLHttpRequest();
    first.open('GET', 'slow');
    first.send();
    const second = new XMLHttpRequest();
    const failed = vi.fn();
    second.onerror = failed;
    second.open('GET', 'queued');
    second.send();
    await vi.advanceTimersByTimeAsync(290_000);
    progress.get(activeSignal)?.();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(failed).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('accepts empty credentials supplied by common asset loaders', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('ok'));
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  xhr.open('GET', './asset.txt', true, '', '');
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  expect(xhr.responseText).toBe('ok');
  expect(() => xhr.open('GET', './asset.txt', true, 'user', '')).toThrow();
});

it.each([
  ['arraybuffer', 'data'],
  ['blob', 'data'],
  ['json', '{"ok":true}'],
] as const)('handles the %s response type', async (type, content) => {
  cleanup = installAssetXhr(
    root,
    vi.fn().mockResolvedValue(new Response(content, { headers: { 'content-type': 'image/png' } })),
  ).dispose;
  const xhr = new XMLHttpRequest();
  xhr.open('GET', 'asset');
  xhr.responseType = type;
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  if (type === 'arraybuffer') expect(new TextDecoder().decode(xhr.response)).toBe(content);
  if (type === 'blob') expect(xhr.response).toMatchObject({ type: 'image/png', size: 4 });
  if (type === 'json') expect(xhr.response).toEqual({ ok: true });
  expect(() => xhr.responseText).toThrow();
});

it('parses XML document responses and honors an overridden MIME type', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response('<level><name>Test</name></level>', {
      headers: { 'content-type': 'application/octet-stream' },
    }),
  );
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  xhr.open('GET', 'level.xml', true, '', '');
  xhr.responseType = 'document';
  xhr.overrideMimeType('application/xml; charset=utf-8');
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  expect(xhr.response).toBe(xhr.responseXML);
  expect(xhr.responseXML?.documentElement.tagName).toBe('level');
  expect(xhr.responseXML?.querySelector('name')?.textContent).toBe('Test');
  expect(() => xhr.overrideMimeType('text/plain')).toThrow();
});

it('passes HEAD, Range and data or blob URLs through the authenticated fetch function', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200, headers: { 'content-length': '24' } }));
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  xhr.open('HEAD', 'data:text/plain,hello');
  xhr.setRequestHeader('Range', 'bytes=0-1');
  xhr.send();
  await vi.waitFor(() => expect(xhr.readyState).toBe(4));
  expect(fetch).toHaveBeenCalledWith(
    'data:text/plain,hello',
    expect.objectContaining({ method: 'HEAD', headers: expect.any(Headers) }),
  );
  expect((fetch.mock.calls[0]![1] as RequestInit).headers).toHaveProperty('get');
  expect(xhr.getResponseHeader('content-length')).toBe('24');
});

it('aborts an in-flight request and ignores a late response', async () => {
  let resolve!: (value: Response) => void;
  const fetch = vi.fn().mockImplementation(
    () =>
      new Promise<Response>((done) => {
        resolve = done;
      }),
  );
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  const events: string[] = [];
  for (const type of ['abort', 'error', 'load', 'loadend']) xhr.addEventListener(type, () => events.push(type));
  xhr.open('GET', 'file');
  xhr.send();
  xhr.abort();
  expect((fetch.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
  expect(xhr.status).toBe(0);
  expect(events).toEqual(['abort', 'loadend']);
  resolve(new Response('late'));
  await Promise.resolve();
  await Promise.resolve();
  expect(events).toEqual(['abort', 'loadend']);
});

it('reports network errors and non-success HTTP responses distinctly', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response('missing', { status: 404 }));
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  const events: string[] = [];
  for (const type of ['error', 'load', 'loadend']) xhr.addEventListener(type, () => events.push(type));
  xhr.open('GET', 'one');
  xhr.send();
  await vi.waitFor(() => expect(events).toEqual(['error', 'loadend']));
  xhr.open('GET', 'two');
  xhr.send();
  await vi.waitFor(() => expect(events).toEqual(['error', 'loadend', 'load', 'loadend']));
  expect(xhr.status).toBe(404);
  expect(xhr.responseText).toBe('missing');
});

it('rejects synchronous requests, mutations, cross-origin URLs and unsupported headers', () => {
  const fetch = vi.fn();
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  expect(() => xhr.open('POST', 'file')).toThrow();
  expect(() => xhr.open('GET', 'file', false)).toThrow();
  expect(() => xhr.open('GET', 'https://evil.example/file')).toThrow();
  xhr.open('GET', 'file');
  expect(() => xhr.setRequestHeader('authorization', 'secret')).toThrow();
  expect(() => xhr.send('body')).toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('aborts pending operations and restores the original constructor on disposal', () => {
  const original = XMLHttpRequest;
  const fetch = vi.fn().mockImplementation(() => new Promise(() => undefined));
  const bridge = installAssetXhr(root, fetch);
  cleanup = bridge.dispose;
  const xhr = new XMLHttpRequest();
  xhr.open('GET', 'file');
  xhr.send();
  const signal = fetch.mock.calls[0]![1].signal as AbortSignal;
  bridge.dispose();
  expect(signal.aborted).toBe(true);
  expect(XMLHttpRequest).toBe(original);
});

it('rejects oversized responses before buffering their body', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response('x', { headers: { 'content-length': String(128 * 1024 * 1024 + 1) } }));
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  const onError = vi.fn();
  xhr.addEventListener('error', onError);
  xhr.open('GET', 'huge');
  xhr.send();
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(xhr.status).toBe(0);
});

it('bounds JSON parser expansion within the reserved aggregate budget', async () => {
  cleanup = installAssetXhr(root, vi.fn().mockResolvedValue(new Response('[1,2,3]')), {
    maxResponseBytes: 16,
    maxTotalBytes: 64,
  }).dispose;
  const xhr = new XMLHttpRequest();
  const onError = vi.fn();
  xhr.onerror = onError;
  xhr.open('GET', 'data.json');
  xhr.responseType = 'json';
  xhr.send();
  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(xhr.status).toBe(0);
});

it('times out a stalled request and aborts its signal', async () => {
  const fetch = vi.fn().mockImplementation(() => new Promise(() => undefined));
  cleanup = installAssetXhr(root, fetch).dispose;
  const xhr = new XMLHttpRequest();
  const onTimeout = vi.fn();
  xhr.addEventListener('timeout', onTimeout);
  xhr.open('GET', 'stalled');
  xhr.timeout = 1;
  xhr.send();
  await vi.waitFor(() => expect(onTimeout).toHaveBeenCalledOnce());
  expect((fetch.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
});
