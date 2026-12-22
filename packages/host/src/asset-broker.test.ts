import { afterEach, expect, it, vi } from 'vitest';
import { serveAssetPort } from './asset-broker.js';

class Port {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  autoAcknowledge = true;
  postMessage = vi.fn(
    (message: { id?: string; status?: number; nonce?: string; body?: ArrayBuffer }, transfer?: Transferable[]) => {
      void transfer;
      if (this.autoAcknowledge && message.status === 200) {
        void Promise.resolve().then(() => this.receive({ ack: message.id, nonce: message.nonce }));
      }
    },
  );
  start = vi.fn();
  close = vi.fn();
  receive(data: unknown) {
    this.onmessage?.({ data } as MessageEvent<unknown>);
  }
}

afterEach(() => vi.unstubAllGlobals());

it('fetches only a selected build and transfers bytes through the port', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { maxAssetBytes: 32 * 1024 * 1024 });
  port.receive({ id: 'one', path: 'assets/caf%C3%A9%20theme.ogg' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch.mock.calls[0]![0]).toBe('/api/v1/artifacts/bytes/game/build/assets/caf%C3%A9%20theme.ogg');
  expect(fetch.mock.calls[0]![1]).toMatchObject({ credentials: 'include', cache: 'no-store', redirect: 'error' });
  const [message, transfer] = port.postMessage.mock.calls.find(([message]) => message.status === 200)!;
  expect(message).toMatchObject({ id: 'one', status: 200 });
  expect(new TextDecoder().decode(message.body)).toBe('asset');
  expect(transfer).toEqual([message.body]);
  stop();
});

it.each([undefined, 'snap_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'])(
  'binds the parent session and optional snapshot (%s) before serving a frame',
  async (snapshotId) => {
    let finish!: (value: Response) => void;
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(new Response('asset'));
    vi.stubGlobal('fetch', fetch);
    const port = new Port();
    const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { frameBinding: true, snapshotId });
    port.receive({ id: 'one', path: 'game.js' });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const [bindingUrl, bindingRequest] = fetch.mock.calls[0]!;
    expect(bindingUrl).toBe('/api/v1/artifacts/frame-bindings');
    const identity = JSON.parse(bindingRequest.body) as { id: string };
    expect(identity.id).toMatch(/^[0-9a-f]{32}$/u);
    expect(identity).toStrictEqual({
      id: identity.id,
      kind: 'build',
      game: 'game',
      build: 'build',
      ...(snapshotId !== undefined ? { snapshotId } : {}),
    });
    const payload = btoa(JSON.stringify({ id: identity.id, expires: Date.now() + 60 * 60_000 }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/u, '');
    const token = `${payload}.${'a'.repeat(43)}`;
    finish(Response.json({ binding: token, renewInMs: 3_600_000 }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [assetUrl, assetRequest] = fetch.mock.calls[1]!;
    expect(assetUrl).toBe('/api/v1/artifacts/bytes/game/build/game.js');
    expect(assetUrl).not.toContain(identity.id);
    expect(new Headers(assetRequest.headers).get('x-ogm-frame-binding')).toBe(token);
    stop();
  },
);

it('renews on the configured API origin before serving concurrent asset requests', async () => {
  const origin = 'https://api.example.test';
  const oldToken = `old.${'a'.repeat(43)}`;
  const newToken = `new.${'b'.repeat(43)}`;
  let finish!: (value: Response) => void;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ binding: oldToken, renewInMs: 0 }))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve)))
    .mockImplementation(async () => new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', {
    frameBinding: true,
    assetApiUrl: (path) => origin + path,
  });
  port.receive({ id: 'one', path: 'one.js' });
  port.receive({ id: 'two', path: 'two.js' });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[1]![0]).toBe(origin + '/api/v1/artifacts/frame-bindings/renew');
  expect(new Headers(fetch.mock.calls[1]![1].headers).get('x-ogm-frame-binding')).toBe(oldToken);
  finish(Response.json({ binding: newToken, renewInMs: 3_600_000 }));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  expect(fetch.mock.calls.map(([url]) => new URL(url).origin)).toEqual([origin, origin, origin, origin]);
  expect(fetch.mock.calls.every(([, init]) => init.credentials === 'include')).toBe(true);
  expect(
    fetch.mock.calls.slice(2).every(([, init]) => new Headers(init.headers).get('x-ogm-frame-binding') === newToken),
  ).toBe(true);
  stop();
});

it('does not renew or fetch assets when the frame closes during registration', async () => {
  let finish!: (value: Response) => void;
  const fetch = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { frameBinding: true });
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  stop();
  finish(Response.json({ binding: `old.${'a'.repeat(43)}`, renewInMs: 0 }));
  await Promise.resolve();
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(['server error', 'network error'])('retries one transient frame registration %s', async (failure) => {
  const token = `bound.${'a'.repeat(43)}`;
  const fetch = vi
    .fn()
    .mockImplementationOnce(() =>
      failure === 'network error'
        ? Promise.reject(new TypeError('offline'))
        : Promise.resolve(new Response(null, { status: 503 })),
    )
    .mockResolvedValueOnce(Response.json({ binding: token, renewInMs: 3_600_000 }))
    .mockResolvedValueOnce(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { frameBinding: true });
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/artifacts/frame-bindings',
    '/api/v1/artifacts/frame-bindings',
    '/api/v1/artifacts/bytes/game/build/game.js',
  ]);
  expect(fetch.mock.calls[0]![1].body).toBe(fetch.mock.calls[1]![1].body);
  stop();

  fetch.mockReset().mockResolvedValue(new Response(null, { status: 404 }));
  const denied = new Port();
  const stopDenied = serveAssetPort(denied as unknown as MessagePort, 'game', 'build', { frameBinding: true });
  denied.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(denied.postMessage.mock.calls.some(([message]) => message.status === 503)).toBe(true));
  expect(fetch).toHaveBeenCalledOnce();
  stopDenied();
});

it('registers again after a registration that failed, for example without a connection', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(Response.json({ binding: `bound.${'a'.repeat(43)}`, renewInMs: 3_600_000 }))
    .mockResolvedValueOnce(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { frameBinding: true });
  for (const [id, status] of [
    ['offline', 503],
    ['online', 200],
  ]) {
    port.receive({ id, path: 'game.js' });
    await vi.waitFor(() =>
      expect(port.postMessage.mock.calls).toContainEqual([expect.objectContaining({ id, status }), expect.anything()]),
    );
  }
  stop();
});

it('retries a registration that stalls without exceeding the frame deadline', async () => {
  vi.useFakeTimers();
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => new Promise<Response>(() => undefined))
    .mockResolvedValueOnce(Response.json({ binding: `bound.${'a'.repeat(43)}`, renewInMs: 3_600_000 }))
    .mockResolvedValueOnce(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', {
    frameBinding: true,
    idleTimeoutMs: 2_000,
  });
  try {
    port.receive({ id: 'one', path: 'game.js' });
    await vi.advanceTimersByTimeAsync(1_100);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('renews once on a rejected binding even when the client clock is behind', async () => {
  const oldToken = `old.${'a'.repeat(43)}`;
  const newToken = `new.${'b'.repeat(43)}`;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ binding: oldToken, renewInMs: 3_600_000 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ binding: newToken, renewInMs: 3_600_000 }))
    .mockResolvedValueOnce(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { frameBinding: true });
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch.mock.calls[2]![0]).toBe('/api/v1/artifacts/frame-bindings/renew');
  expect(new Headers(fetch.mock.calls[3]![1].headers).get('x-ogm-frame-binding')).toBe(newToken);
  stop();
});

it('binds preview requests to the selected ticket and immutable build', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('preview'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const buildId = 'preview-12345678-1234-1234-1234-123456789abc';
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', buildId, { previewTicket: '123' });
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch.mock.calls[0]![0]).toBe(`/api/v1/artifacts/preview-bytes/game/123/${buildId}/game.js`);
  expect(() => serveAssetPort(port as unknown as MessagePort, 'game', buildId, { previewTicket: '../4' })).toThrow();
  stop();
});

it('binds live requests to the selected ticket and generation', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('live'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const generation = '12345678-1234-1234-1234-123456789abc';
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', generation, { liveTicket: '123' });
  port.receive({ id: 'one', path: 'game.js' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch.mock.calls[0]![0]).toBe(`/api/v1/artifacts/live-bytes/game/123/${generation}/game.js`);
  expect(() => serveAssetPort(port as unknown as MessagePort, 'game', generation, { liveTicket: '../4' })).toThrow();
  stop();
});

it('reports actual asset bytes and completed successes, but not failures or request starts', async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(stream))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const onProgress = vi.fn();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { onProgress });
  port.receive({ id: 'one', path: 'index.html' });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(onProgress).not.toHaveBeenCalled();
  controller.enqueue(new Uint8Array([1]));
  await vi.waitFor(() => expect(onProgress).toHaveBeenCalled());
  for (let index = 0; index < 20; index += 1) controller.enqueue(new Uint8Array([1]));
  controller.close();
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(onProgress.mock.calls.length).toBeLessThan(4);
  const progressCount = onProgress.mock.calls.length;
  port.receive({ id: 'two', path: 'missing.bin' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 404)).toBe(true));
  expect(onProgress).toHaveBeenCalledTimes(progressCount);
  stop();
});

it('rejects traversal, foreign URLs and duplicate ids without sending another request', async () => {
  const fetch = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'one', path: 'index.html' });
  port.receive({ id: 'one', path: 'index.html' });
  port.receive({ id: 'two', path: '../other/file' });
  port.receive({ id: 'three', path: 'https://evil.test/file' });
  port.receive({ id: 'four', path: 'assets/a%2Fb' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(port.postMessage.mock.calls.map(([message]) => message.status).filter(Boolean)).toEqual([400, 400, 400, 400]);
  stop();
});

it('bounds concurrency and aborts pending work when the frame is disposed', () => {
  const signals: AbortSignal[] = [];
  const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.signal) signals.push(init.signal);
    return new Promise<Response>(() => undefined);
  });
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { maxAssetBytes: 32 * 1024 * 1024 });
  for (let index = 0; index < 10; index += 1) port.receive({ id: String(index), path: `assets/${index}.bin` });
  expect(fetch).toHaveBeenCalledTimes(4);
  const signal = signals[0]!;
  stop();
  expect(signal.aborted).toBe(true);
  expect(port.close).toHaveBeenCalled();
});

it('releases a stalled stream slot and starts a queued request', async () => {
  vi.useFakeTimers();
  try {
    let calls = 0;
    const fetch = vi.fn(async () => {
      calls += 1;
      return calls <= 4 ? new Response(new ReadableStream({ start() {} })) : new Response('ok');
    });
    vi.stubGlobal('fetch', fetch);
    const port = new Port();
    const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', {
      idleTimeoutMs: 10,
      maxAssetBytes: 32 * 1024 * 1024,
    });
    for (let index = 0; index < 5; index += 1) port.receive({ id: String(index), path: `assets/${index}.bin` });
    await vi.advanceTimersByTimeAsync(11);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(port.postMessage.mock.calls.filter(([message]) => message.status === 503)).toHaveLength(4);
    expect(port.postMessage.mock.calls.some(([message]) => message.id === '4' && message.status === 200)).toBe(true);
    stop();
  } finally {
    vi.useRealTimers();
  }
});

it('serializes assets when the buffer budget cannot accommodate them together', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('12345678')),
  );
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', {
    maxAssetBytes: 8,
    maxBufferedBytes: 16,
  });
  for (let index = 0; index < 4; index += 1) port.receive({ id: String(index), path: `assets/${index}.bin` });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.filter(([message]) => message.status === 200)).toHaveLength(4),
  );
  expect(
    port.postMessage.mock.calls.filter(([message]) => message.status).every(([message]) => message.status === 200),
  ).toBe(true);
  port.receive({ id: 'later', path: 'assets/later.bin' });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.some(([message]) => message.id === 'later' && message.status === 200)).toBe(
      true,
    ),
  );
  stop();
});

it('does not release a transferred buffer until the frame acknowledges its nonce', async () => {
  const fetch = vi.fn(async () => new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  port.autoAcknowledge = false;
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'one', path: 'a.bin' });
  port.receive({ id: 'two', path: 'b.bin' });
  await vi.waitFor(() => expect(port.postMessage.mock.calls.some(([message]) => message.status === 200)).toBe(true));
  expect(fetch).toHaveBeenCalledTimes(1);
  const first = port.postMessage.mock.calls.find(([message]) => message.status === 200)![0];
  port.receive({ ack: 'one', nonce: 'wrong' });
  expect(fetch).toHaveBeenCalledTimes(1);
  port.receive({ ack: 'one', nonce: first.nonce });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  stop();
});

it('retires the port when a transferred buffer is never acknowledged', async () => {
  vi.useFakeTimers();
  try {
    const fetch = vi.fn(async () => new Response('asset'));
    vi.stubGlobal('fetch', fetch);
    const port = new Port();
    port.autoAcknowledge = false;
    const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { idleTimeoutMs: 10 });
    port.receive({ id: 'one', path: 'a.bin' });
    port.receive({ id: 'two', path: 'b.bin' });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(port.close).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    stop();
  } finally {
    vi.useRealTimers();
  }
});

it('closes the broker if the frame port can no longer receive messages', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('asset')),
  );
  const port = new Port();
  port.postMessage.mockImplementation(() => {
    throw new Error('port unavailable');
  });
  serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'one', path: 'a.bin' });
  expect(port.close).toHaveBeenCalledTimes(1);
  await Promise.resolve();
});

it('cancels an oversized response body', async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({ cancel });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(stream, { headers: { 'content-length': '20' } })),
  );
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', { maxAssetBytes: 10 });
  port.receive({ id: 'large', path: 'assets/large.bin' });
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ id: 'large', status: 413 }, []));
  expect(cancel).toHaveBeenCalled();
  stop();
});

it('handles small stream views over a shared larger backing buffer', async () => {
  const backing = new Uint8Array(1024);
  backing.set(new TextEncoder().encode('12345678'));
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(backing.subarray(0, 4));
      controller.enqueue(backing.subarray(4, 8));
      controller.close();
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(stream)),
  );
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build', {
    maxAssetBytes: 8,
    maxBufferedBytes: 16,
  });
  port.receive({ id: 'views', path: 'assets/view.bin' });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.some(([message]) => message.id === 'views' && message.status === 200)).toBe(
      true,
    ),
  );
  stop();
});

it('cancels queued and active requests without closing the shared port', async () => {
  const signals: AbortSignal[] = [];
  const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    signals.push(init!.signal!);
    return new Promise<Response>(() => undefined);
  });
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'active', path: 'active.bin' });
  port.receive({ id: 'queued', path: 'queued.bin' });
  port.receive({ cancel: 'queued' });
  port.receive({ cancel: 'active' });
  await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.filter(([message]) => message.status === 499)).toHaveLength(2),
  );
  port.receive({ id: 'next', path: 'next.bin' });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(port.close).not.toHaveBeenCalled();
  stop();
});

it('keeps a transferred response reserved until acknowledgment even if canceled', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('asset')),
  );
  const port = new Port();
  port.autoAcknowledge = false;
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'first', path: 'first.bin' });
  port.receive({ id: 'next', path: 'next.bin' });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.some(([message]) => message.id === 'first' && message.status === 200)).toBe(
      true,
    ),
  );
  const first = port.postMessage.mock.calls.find(([message]) => message.id === 'first' && message.status === 200)![0];
  port.receive({ cancel: 'first' });
  expect(port.close).not.toHaveBeenCalled();
  port.receive({ ack: 'first', nonce: first.nonce });
  await vi.waitFor(() =>
    expect(port.postMessage.mock.calls.some(([message]) => message.id === 'next' && message.status === 200)).toBe(true),
  );
  expect(port.close).not.toHaveBeenCalled();
  stop();
});

it('rejects malformed ranges and methods from an untrusted port', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const port = new Port();
  const stop = serveAssetPort(port as unknown as MessagePort, 'game', 'build');
  port.receive({ id: 'one', path: 'video.mp4', method: 'POST' });
  port.receive({ id: 'two', path: 'video.mp4', method: 'GET', range: 'bytes=0-1,4-5' });
  port.receive({ id: 'three', path: 'video.mp4', method: 'GET', range: `bytes=${'0'.repeat(129)}-1` });
  expect(fetch).not.toHaveBeenCalled();
  expect(port.postMessage.mock.calls.map(([message]) => message.status)).toEqual([400, 400, 400]);
  stop();
});
