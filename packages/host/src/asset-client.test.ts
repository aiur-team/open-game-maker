// @vitest-environment node
import { MessageChannel } from 'node:worker_threads';
import { afterEach, expect, it, vi } from 'vitest';
import { createAssetClient, type AssetRequestOptions, type AssetResult } from './asset-client.js';
import { serveAssetPort } from './asset-broker.js';

afterEach(() => vi.unstubAllGlobals());

it('does not expose the private port to a replaced MessageEvent.data getter', async () => {
  const channel = new MessageChannel();
  const client = createAssetClient(channel.port1 as unknown as MessagePort);
  const descriptor = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')!;
  let stolen = false;
  Object.defineProperty(MessageEvent.prototype, 'data', {
    ...descriptor,
    get() {
      if (this.currentTarget === channel.port1) stolen = true;
      return descriptor.get!.call(this);
    },
  });
  try {
    const pending = client.read('file.bin');
    channel.port2.postMessage({ id: '0', status: 200, nonce: 'receipt', body: new ArrayBuffer(1) });
    expect((await pending).byteLength).toBe(1);
    expect(stolen).toBe(false);
  } finally {
    Object.defineProperty(MessageEvent.prototype, 'data', descriptor);
    client.close();
    channel.port2.close();
  }
});

it('does not expose its private port to prototype patches installed after startup', async () => {
  class PrivatePort {
    private message: ((event: MessageEvent<unknown>) => void) | null = null;
    get onmessage() {
      return this.message;
    }
    set onmessage(value: ((event: MessageEvent<unknown>) => void) | null) {
      this.message = value;
    }
    sent: unknown[] = [];
    postMessage(value: unknown) {
      this.sent.push(value);
    }
    close() {}
    start() {}
  }
  const port = new PrivatePort();
  const client = createAssetClient(port as unknown as MessagePort);
  const interceptedSend = vi.spyOn(PrivatePort.prototype, 'postMessage');
  const interceptedClose = vi.spyOn(PrivatePort.prototype, 'close');
  const descriptor = Object.getOwnPropertyDescriptor(PrivatePort.prototype, 'onmessage')!;
  let interceptedSetter = false;
  Object.defineProperty(PrivatePort.prototype, 'onmessage', {
    configurable: true,
    get: descriptor.get,
    set() {
      interceptedSetter = true;
    },
  });
  try {
    const pending = client.read('file.bin');
    port.onmessage?.(
      new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'receipt', body: new ArrayBuffer(1) } }),
    );
    expect((await pending).byteLength).toBe(1);
    client.close();
    expect(port.sent).toHaveLength(2);
    expect(interceptedSend).not.toHaveBeenCalled();
    expect(interceptedClose).not.toHaveBeenCalled();
    expect(interceptedSetter).toBe(false);
  } finally {
    interceptedSend.mockRestore();
    interceptedClose.mockRestore();
    Object.defineProperty(PrivatePort.prototype, 'onmessage', descriptor);
  }
});

it('requests bytes over a port without putting credentials in the frame URL', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    expect(new TextDecoder().decode(await client.read('assets/item.bin'))).toBe('asset');
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/artifacts/bytes/game/build/assets/item.bin');
    await expect(client.read('../other/file')).rejects.toThrow('Asset unavailable');
  } finally {
    client.close();
    stop();
  }
});

it('rejects outstanding requests when the channel closes', async () => {
  const channel = new MessageChannel();
  const client = createAssetClient(channel.port1 as unknown as MessagePort);
  const pending = client.read('asset.bin');
  client.close();
  await expect(pending).rejects.toThrow('Asset channel closed');
  await expect(client.read('asset.bin')).rejects.toThrow('Asset channel closed');
  channel.port2.close();
});

it('reports authenticated transfer progress to the request consumer', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const progress = vi.fn();
  const pending = client.request('file.bin', { method: 'GET', onProgress: progress });
  port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '0' } }));
  port.onmessage?.(new MessageEvent('message', { data: { type: 'progress', id: '0' } }));
  expect(progress).toHaveBeenCalledTimes(2);
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'ok', body: new ArrayBuffer(1) } }),
  );
  await pending;
  client.close();
});

it('reports shared-channel progress to reads waiting for a broker slot', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const waiting = vi.fn();
  const first = client.request('active.bin', { method: 'GET' });
  const second = client.request('queued.bin', { method: 'GET', onQueueProgress: waiting });
  port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '0' } }));
  expect(waiting).toHaveBeenCalledOnce();
  port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '1' } }));
  port.onmessage?.(new MessageEvent('message', { data: { type: 'progress', id: '0' } }));
  expect(waiting).toHaveBeenCalledOnce();
  for (const id of ['0', '1'])
    port.onmessage?.(new MessageEvent('message', { data: { id, status: 200, nonce: 'ok', body: new ArrayBuffer(1) } }));
  await Promise.all([first, second]);
  client.close();
});

it('does not expose pending requests to a game-patched map iterator during progress', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const first = client.request('active.bin', { method: 'GET' });
  const waiting = vi.fn();
  const second = client.request('queued.bin', { method: 'GET', onQueueProgress: waiting });
  const event = new MessageEvent('message', { data: { type: 'progress', id: '0' } });
  const original = Map.prototype.values;
  const originalGet = Map.prototype.get;
  let exposed = false;
  Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) {
    const value = originalGet.call(this, key);
    if (value && typeof value === 'object' && 'path' in value) exposed = true;
    return value;
  } as typeof Map.prototype.get;
  Map.prototype.values = function (this: Map<unknown, unknown>) {
    const iterator = original.call(this);
    return {
      [Symbol.iterator]: function* () {
        for (const value of iterator) {
          if (value && typeof value === 'object' && 'path' in value && value.path === 'queued.bin') exposed = true;
          yield value;
        }
      },
    } as MapIterator<unknown>;
  } as typeof Map.prototype.values;
  try {
    port.onmessage?.(event);
  } finally {
    Map.prototype.values = original;
    Map.prototype.get = originalGet;
  }
  expect(exposed).toBe(false);
  expect(waiting).toHaveBeenCalledOnce();
  for (const id of ['0', '1'])
    port.onmessage?.(new MessageEvent('message', { data: { id, status: 200, nonce: 'ok', body: new ArrayBuffer(1) } }));
  await Promise.all([first, second]);
  client.close();
});

it('does not expose pending requests to inherited game-defined progress getters', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const pending = client.request('file.bin', { method: 'GET' });
  const event = new MessageEvent('message', { data: { type: 'progress', id: '0' } });
  let exposed = false;
  Object.defineProperty(Object.prototype, 'onProgress', {
    configurable: true,
    get() {
      exposed = true;
      return undefined;
    },
  });
  try {
    port.onmessage?.(event);
  } finally {
    Reflect.deleteProperty(Object.prototype, 'onProgress');
  }
  expect(exposed).toBe(false);
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'ok', body: new ArrayBuffer(1) } }),
  );
  await pending;
  client.close();
});

it('ignores inherited progress callbacks when enqueuing a request', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const options: AssetRequestOptions = { method: 'GET' };
  const event = new MessageEvent('message', { data: { type: 'progress', id: '0' } });
  let called = false;
  Object.defineProperty(Object.prototype, 'onProgress', {
    configurable: true,
    get() {
      return () => {
        called = true;
      };
    },
  });
  let pending!: Promise<AssetResult>;
  try {
    pending = client.request('file.bin', options);
    port.onmessage?.(event);
  } finally {
    Reflect.deleteProperty(Object.prototype, 'onProgress');
  }
  expect(called).toBe(false);
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'ok', body: new ArrayBuffer(1) } }),
  );
  await pending;
  client.close();
});

it('queues a large preload burst and delivers all responses', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('x')),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    const results = await Promise.all(Array.from({ length: 329 }, (_, index) => client.read(`assets/${index}.bin`)));
    expect(results).toHaveLength(329);
    expect(results.every((result) => result.byteLength === 1)).toBe(true);
  } finally {
    client.close();
    stop();
  }
});

it('rejects outstanding reads when the broker closes its port', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  const pending = client.read('asset.bin');
  stop();
  await expect(pending).rejects.toThrow('Asset channel closed');
  client.close();
});

it('times out a lost response even while another request completes', async () => {
  vi.useFakeTimers();
  try {
    const port = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      postMessage: vi.fn(),
      start: vi.fn(),
      close: vi.fn(),
    };
    const client = createAssetClient(port as unknown as MessagePort);
    const lost = client.read('lost.bin');
    const rejection = expect(lost).rejects.toThrow('Asset channel closed');
    port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '0' } }));
    await vi.advanceTimersByTimeAsync(59_000);
    const later = client.read('later.bin');
    port.onmessage?.(
      new MessageEvent('message', { data: { id: '1', status: 200, nonce: 'receipt', body: new ArrayBuffer(1) } }),
    );
    expect((await later).byteLength).toBe(1);
    await vi.advanceTimersByTimeAsync(1_001);
    await rejection;
  } finally {
    vi.useRealTimers();
  }
});

it('keeps queued requests alive while a slow active request makes progress', async () => {
  vi.useFakeTimers();
  try {
    const port = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
      postMessage: vi.fn(),
      start: vi.fn(),
      close: vi.fn(),
    };
    const client = createAssetClient(port as unknown as MessagePort);
    const first = client.read('first.bin');
    const second = client.read('second.bin');
    port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '0' } }));
    for (let index = 0; index < 20; index += 1) {
      await vi.advanceTimersByTimeAsync(20_000);
      port.onmessage?.(new MessageEvent('message', { data: { type: 'progress', id: '0' } }));
    }
    port.onmessage?.(
      new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'one', body: new ArrayBuffer(1) } }),
    );
    port.onmessage?.(new MessageEvent('message', { data: { type: 'started', id: '1' } }));
    port.onmessage?.(
      new MessageEvent('message', { data: { id: '1', status: 200, nonce: 'two', body: new ArrayBuffer(1) } }),
    );
    expect((await Promise.all([first, second])).map((value) => value.byteLength)).toEqual([1, 1]);
    client.close();
  } finally {
    vi.useRealTimers();
  }
});

it('retries a larger asset with a larger admission limit', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const pending = client.read('large.bin');
  port.onmessage?.(new MessageEvent('message', { data: { id: '0', status: 413 } }));
  expect(port.postMessage.mock.calls[1]![0]).toMatchObject({ id: '0', limit: 128 * 1024 * 1024 });
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'receipt', body: new ArrayBuffer(1) } }),
  );
  expect((await pending).byteLength).toBe(1);
  client.close();
});

it('starts four small assets concurrently under the default limits', async () => {
  const fetch = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetch);
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  const requests = Array.from({ length: 8 }, (_, index) => client.read(`${index}.bin`).catch(() => undefined));
  try {
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  } finally {
    client.close();
    stop();
    await Promise.all(requests);
  }
});

it('enforces a caller-supplied streaming size limit without retrying larger', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('123456')),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    await expect(client.read('module.js', 4)).rejects.toThrow('Asset unavailable');
  } finally {
    client.close();
    stop();
  }
});

it('honors a request-specific byte limit before transferring the response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('123456')),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    const result = await client.request('image.png', { method: 'GET', maximumBytes: 4 });
    expect(result.status).toBe(413);
    expect(result.body.byteLength).toBe(0);
  } finally {
    client.close();
    stop();
  }
});

it('cancels one in-flight read and acknowledges a response already in transit', async () => {
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  };
  const client = createAssetClient(port as unknown as MessagePort);
  const controller = new AbortController();
  const pending = client.read('cancel.bin', undefined, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(port.postMessage).toHaveBeenCalledWith({ cancel: '0' });
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '0', status: 200, nonce: 'receipt', body: new ArrayBuffer(1) } }),
  );
  expect(port.postMessage).toHaveBeenCalledWith({ ack: '0', nonce: 'receipt' });
  const next = client.read('next.bin');
  port.onmessage?.(
    new MessageEvent('message', { data: { id: '1', status: 200, nonce: 'next', body: new ArrayBuffer(1) } }),
  );
  await expect(next).resolves.toBeInstanceOf(ArrayBuffer);
  client.close();
});

it('drops a canceled client-side queued read without posting it to the broker', async () => {
  const port = { onmessage: null, postMessage: vi.fn(), start: vi.fn(), close: vi.fn() };
  const client = createAssetClient(port as unknown as MessagePort);
  const outstanding = Array.from({ length: 200 }, (_, index) => client.read(`${index}.bin`).catch(() => undefined));
  const controller = new AbortController();
  const queued = client.read('queued.bin', undefined, controller.signal);
  controller.abort();
  await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
  expect(port.postMessage).toHaveBeenCalledTimes(200);
  client.close();
  await Promise.all(outstanding);
});

it('propagates cancellation to the broker and leaves other reads usable', async () => {
  let canceledSignal: AbortSignal | undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      if (url.endsWith('/cancel.bin')) {
        canceledSignal = init.signal!;
        return new Promise<Response>(() => undefined);
      }
      return Promise.resolve(new Response('ok'));
    }),
  );
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  const controller = new AbortController();
  try {
    const canceled = client.read('cancel.bin', undefined, controller.signal);
    await vi.waitFor(() => expect(canceledSignal).toBeDefined());
    controller.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(canceledSignal?.aborted).toBe(true));
    expect(new TextDecoder().decode(await client.read('other.bin'))).toBe('ok');
  } finally {
    client.close();
    stop();
  }
});

it('preserves HEAD, byte-range and error responses and their safe headers', async () => {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (url.endsWith('/missing.mp4')) return new Response(null, { status: 404 });
    if (init.method === 'HEAD')
      return new Response(null, { headers: { 'content-length': '10', 'x-ogm-asset-content-type': 'video/mp4' } });
    if (headers.get('range') === 'bytes=2-4')
      return new Response('234', {
        status: 206,
        headers: {
          'content-range': 'bytes 2-4/10',
          'accept-ranges': 'bytes',
          'content-length': '3',
          'x-ogm-asset-content-type': 'video/mp4',
          'x-secret': 'hidden',
        },
      });
    if (headers.get('range') === 'bytes=30-')
      return new Response(null, { status: 416, headers: { 'content-range': 'bytes */10' } });
    return new Response(null, { status: 503, headers: { 'retry-after': '1' } });
  });
  vi.stubGlobal('fetch', fetch);
  const channel = new MessageChannel();
  const stop = serveAssetPort(channel.port1 as unknown as MessagePort, 'game', 'build');
  const client = createAssetClient(channel.port2 as unknown as MessagePort);
  try {
    const head = await client.request('video.mp4', { method: 'HEAD' });
    expect(head).toMatchObject({
      status: 200,
      headers: { 'content-length': '10', 'x-ogm-asset-content-type': 'video/mp4' },
    });
    expect(head.body.byteLength).toBe(0);
    const part = await client.request('video.mp4', { method: 'GET', range: 'bytes=2-4' });
    expect(part).toMatchObject({ status: 206, headers: { 'content-range': 'bytes 2-4/10', 'accept-ranges': 'bytes' } });
    expect(part.headers['x-secret']).toBeUndefined();
    expect(new TextDecoder().decode(part.body)).toBe('234');
    expect(await client.request('video.mp4', { method: 'GET', range: 'bytes=30-' })).toMatchObject({
      status: 416,
      headers: { 'content-range': 'bytes */10' },
    });
    expect(await client.request('missing.mp4', { method: 'GET' })).toMatchObject({ status: 404 });
    await expect(client.read('missing.mp4')).rejects.toMatchObject({ status: 404 });
    expect(await client.request('video.mp4', { method: 'GET' })).toMatchObject({
      status: 503,
      headers: { 'retry-after': '1' },
    });
  } finally {
    client.close();
    stop();
  }
});

it('rejects malformed or multipart ranges before posting', async () => {
  const port = { onmessage: null, postMessage: vi.fn(), start: vi.fn(), close: vi.fn() };
  const client = createAssetClient(port as unknown as MessagePort);
  await expect(client.request('file.mp4', { method: 'GET', range: 'bytes=0-1,4-5' })).rejects.toThrow('Invalid range');
  await expect(client.request('file.mp4', { method: 'GET', range: `bytes=${'0'.repeat(129)}-1` })).rejects.toThrow(
    'Invalid range',
  );
  expect(port.postMessage).not.toHaveBeenCalled();
  client.close();
});
