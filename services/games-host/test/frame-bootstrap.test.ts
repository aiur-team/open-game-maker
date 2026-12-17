import { createContext, runInContext, type Context } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENTRY_AUDIO } from '../src/entry-audio.js';
import { frameBootstrap, frameRuntimeFile, frameRuntimeResponse } from '../src/frame-bootstrap.js';
import { FRAME_OBSERVER } from '../src/frame-observer.js';

const appOrigin = 'https://app.example.test';
const proof = 'c'.repeat(32);
const url = '/frame-bootstrap/game/build/index.html';
const runtimeSource = `Object.defineProperty(globalThis, 'OGMFrameRuntime', { configurable: false, writable: true, value: { startFrameRuntime(options) { globalThis.started = options; return Promise.resolve(); } } }); const text = '</script><script>bad()</script>';`;
afterEach(() => vi.useRealTimers());

const post = (body = `proof=${proof}`, origin = appOrigin) =>
  frameBootstrap(
    new Request(`https://games.example.test${url}?scenario=demo`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    }),
    appOrigin,
    'game',
    'build',
    runtimeSource,
  );

describe('frame bootstrap', () => {
  it('serves a sandboxed no-store response without a reusable script nonce or network script sources', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(response.headers.get('permissions-policy')).toBe('microphone=(self), camera=(), geolocation=(), payment=()');
    expect(response.headers.get('set-cookie')).toBeNull();
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain(`frame-ancestors ${appOrigin}`);
    expect(policy).toContain('sandbox allow-scripts allow-pointer-lock');
    expect(policy).not.toContain('allow-same-origin');
    expect(policy.split('; ').find((directive) => directive.startsWith('script-src '))).toBe(
      "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'",
    );
    expect(policy).toContain("style-src blob: 'unsafe-inline'");
    expect(policy).toContain('img-src blob: data:');
    expect(policy).toContain('media-src blob:');
    expect(policy).toContain('font-src blob:');
    expect(policy).toContain('worker-src blob:');
    expect(policy).toContain('connect-src blob: data:');
    expect(policy).not.toContain('nonce-');
    expect(policy).not.toMatch(/'sha(?:256|384|512)-/u);
    const html = await response.text();
    expect(html).toContain('<script>');
    expect(html).not.toContain('nonce=');
    expect(html.match(/<script>/gu)).toHaveLength(2);
    expect(html).not.toContain(runtimeSource);
  });

  it('removes the bootstrap before listening and acknowledges exactly one trusted parent port', async () => {
    const html = await (await post()).text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1]!);
    expect(scripts).toHaveLength(2);
    const parent = {};
    const removeScript = vi.fn();
    const removeRuntimeScript = vi.fn();
    let listener: ((event: unknown) => void) | undefined;
    let onPageHide: ((event: { persisted: boolean }) => void) | undefined;
    const removeEventListener = vi.fn();
    const addEventListener = vi.fn((_type: string, callback: (event: unknown) => void) => {
      expect(removeScript).toHaveBeenCalledTimes(2);
      if (_type === 'message') listener = callback;
      if (_type === 'pagehide') onPageHide = callback as (event: { persisted: boolean }) => void;
    });
    const microtasks: (() => void)[] = [];
    const document = {
      currentScript: { remove: removeScript },
      createElement: () => ({ textContent: '', remove: removeRuntimeScript }),
      head: { append: (element: { textContent: string }) => runInContext(element.textContent, context) },
    };
    const context = createContext({
      document,
      window: { parent, addEventListener, removeEventListener },
      location: { href: 'https://games.example.test/frame-bootstrap/game/build/index.html?scenario=demo' },
      atob,
      TextDecoder,
      Uint8Array,
      URL,
      queueMicrotask: (task: () => void) => microtasks.push(task),
    });
    runInContext(scripts[0]!, context);
    expect(removeRuntimeScript).toHaveBeenCalledOnce();
    runInContext(scripts[1]!, context);
    expect(context.OGMFrameRuntime).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(context, 'OGMFrameRuntime')?.configurable).toBe(false);
    const originalClose = vi.fn();
    class FramePort {
      postMessage = vi.fn();
      close() {
        originalClose();
      }
    }
    const port = new FramePort();
    const event = {
      isTrusted: true,
      source: parent,
      origin: appOrigin,
      data: { type: 'ogm.asset.init' },
      ports: [port],
    };
    listener?.({ ...event, isTrusted: false });
    listener?.({ ...event, source: {} });
    listener?.({ ...event, origin: 'https://other.example.test' });
    listener?.({ ...event, ports: [] });
    expect(port.postMessage).not.toHaveBeenCalled();
    listener?.(event);
    expect(removeEventListener).toHaveBeenCalledWith('message', listener);
    expect(port.postMessage).toHaveBeenCalledOnce();
    expect(port.postMessage.mock.calls[0]?.[0]).toEqual({ type: 'ogm.asset.ready', proof });
    expect(context.started).toBeUndefined();
    microtasks.shift()?.();
    expect(context.started).toMatchObject({
      port,
      gameId: 'game',
      buildId: 'build',
      rootUrl: 'https://games.example.test/frame-bootstrap/game/build/',
      nonce: 'unused',
    });
    listener?.(event);
    expect(port.postMessage).toHaveBeenCalledOnce();
    expect(originalClose).not.toHaveBeenCalled();
    const patchedClose = vi.spyOn(FramePort.prototype, 'close');
    try {
      onPageHide?.({ persisted: true });
      expect(originalClose).not.toHaveBeenCalled();
      onPageHide?.({ persisted: false });
      expect(originalClose).toHaveBeenCalledOnce();
      expect(patchedClose).not.toHaveBeenCalled();
    } finally {
      patchedClose.mockRestore();
    }
  });

  it('rejects cross-site origins and malformed forms without reflecting their contents', async () => {
    const denied = await post(`proof=${proof}`, 'https://attacker.example.test');
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain(proof);
    for (const body of [
      '',
      'proof=bad',
      `proof=${proof}&proof=${proof}`,
      `proof=${proof}&x=1`,
      `proof=${'a'.repeat(129)}`,
    ]) {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).not.toContain(proof);
    }
    const noOrigin = new Request(`https://games.example.test${url}`, { method: 'POST', body: `proof=${proof}` });
    expect((await frameBootstrap(noOrigin, appOrigin, 'game', 'build', runtimeSource)).status).toBe(403);
  });

  it('fails closed if the trusted runtime is missing, blank, or too large', async () => {
    for (const source of ['', '   ', 'x'.repeat(4 * 1024 * 1024 + 1)]) {
      const request = new Request(`https://games.example.test${url}`, {
        method: 'POST',
        headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
        body: `proof=${proof}`,
      });
      const response = await frameBootstrap(request, appOrigin, 'game', 'build', source);
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).not.toContain(proof);
    }
  });

  it('does not accept a port when the bundle fails to expose the runtime entry point', async () => {
    const request = new Request(`https://games.example.test${url}`, {
      method: 'POST',
      headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      body: `proof=${proof}`,
    });
    const html = await (await frameBootstrap(request, appOrigin, 'game', 'build', 'globalThis.unrelated = 1;')).text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1]!);
    const addEventListener = vi.fn();
    const document = {
      currentScript: { remove: vi.fn() },
      createElement: () => ({ textContent: '', remove: vi.fn() }),
      head: { append: (element: { textContent: string }) => runInContext(element.textContent, context) },
    };
    const context = createContext({ document, window: { addEventListener }, atob, TextDecoder, Uint8Array });
    for (const script of scripts) runInContext(script, context);
    expect(addEventListener).not.toHaveBeenCalled();
    expect(context.OGMFrameRuntime).toBeUndefined();
  });

  it('stops reading an oversized streaming body even without content-length', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(129));
      },
      cancel,
    });
    const request = new Request(`https://games.example.test${url}`, {
      method: 'POST',
      headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    expect((await frameBootstrap(request, appOrigin, 'game', 'build', runtimeSource)).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cancels a stalled request body after its deadline', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const request = new Request(`https://games.example.test${url}`, {
      method: 'POST',
      headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const pending = frameBootstrap(request, appOrigin, 'game', 'build', runtimeSource);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not accept a valid proof prefix when the request stalls without ending', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`proof=${proof}`));
      },
      cancel,
    });
    const request = new Request(`https://games.example.test${url}`, {
      method: 'POST',
      headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      body,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    const pending = frameBootstrap(request, appOrigin, 'game', 'build', runtimeSource);
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
  });
});

function gameFrame(globals: Record<string, unknown>): Context {
  const context = createContext(globals);
  runInContext('globalThis.window = globalThis', context);
  return context;
}

function guardGlobals(frame: Context, ...names: string[]): void {
  for (const name of names) {
    Object.defineProperty(frame, name, {
      get() {
        throw new TypeError(`mini subset: ${name} is not available`);
      },
    });
  }
}

it('signals the first rendered frame after Mini guards the canvas and CSS globals', () => {
  class Canvas {
    isConnected = true;
    parentElement = null;
    getBoundingClientRect = () => ({ width: 320, height: 240, left: 0, top: 0, right: 320, bottom: 240 });
  }
  const paint = vi.fn();
  class Context2D {
    canvas = new Canvas();
    fillRect(x: number, y: number, width: number, height: number) {
      paint(x, y, width, height);
    }
  }
  class MutationObserver {
    observe() {}
    disconnect() {}
  }
  const postMessage = vi.fn();
  const dispatchEvent = vi.fn();
  const frame = gameFrame({
    HTMLCanvasElement: Canvas,
    CanvasRenderingContext2D: Context2D,
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
    MutationObserver,
    innerWidth: 320,
    innerHeight: 240,
    document: {},
    addEventListener: vi.fn(),
    dispatchEvent,
    parent: { postMessage },
    Event,
  });

  runInContext(FRAME_OBSERVER, frame);
  guardGlobals(frame, 'HTMLCanvasElement', 'getComputedStyle');

  new Context2D().fillRect(0, 0, 1, 1);

  expect(paint).toHaveBeenCalledExactlyOnceWith(0, 0, 1, 1);
  expect(frame.__ogmObservedFrame).toBe(true);
  expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'ogm-observed-frame' }));
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ogm.frame.ready.v2' }, '*');
});

it('allows the Mini font renderer to create its private canvas with the entry audio gate installed', () => {
  class Canvas {}
  class Document {
    createElement() {
      return new Canvas();
    }
  }
  class MediaElement {}
  Object.defineProperties(MediaElement.prototype, {
    muted: { get: () => false, set: vi.fn(), configurable: true },
    volume: { get: () => 1, set: vi.fn(), configurable: true },
  });
  let notify: (records: { addedNodes: object[] }[]) => void;
  class MutationObserver {
    constructor(callback: typeof notify) {
      notify = callback;
    }
    observe() {}
  }
  const document = new Document();
  const frame = gameFrame({
    document,
    Document,
    HTMLMediaElement: MediaElement,
    Element: class {},
    Node: class {},
    MutationObserver,
    addEventListener: vi.fn(),
  });

  runInContext(ENTRY_AUDIO, frame);
  const createCanvas = document.createElement.bind(document);
  guardGlobals(frame, 'HTMLMediaElement');

  const canvas = createCanvas();
  expect(canvas).toBeInstanceOf(Canvas);
  expect(() => notify([{ addedNodes: [canvas] }])).not.toThrow();
});

it('names the runtime by hash so a repeat load reuses it instead of downloading it inline again', async () => {
  const request = new Request(`https://games.example.test${url}`, {
    method: 'POST',
    headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
    body: `proof=${proof}`,
  });
  const response = await frameBootstrap(
    request,
    appOrigin,
    'game',
    'build',
    runtimeSource,
    'https://games.example.test',
  );
  const { path, integrity } = frameRuntimeFile(runtimeSource);
  const html = await response.text();
  expect(html).toContain(
    `<script id="ogm-frame-runtime" src="https://games.example.test${path}" integrity="${integrity}" crossorigin="anonymous"></script>`,
  );
  expect(html).not.toContain(Buffer.from(runtimeSource).toString('base64'));
  expect(html).toContain("document.getElementById('ogm-frame-runtime').remove();");
  expect(response.headers.get('content-security-policy')).toContain(
    `script-src 'unsafe-inline' blob: 'wasm-unsafe-eval' https://games.example.test${path};`,
  );

  const file = frameRuntimeResponse(runtimeSource, path);
  expect(file.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(file.headers.get('access-control-allow-origin')).toBe('*');
  expect(await file.text()).toBe(runtimeSource);
  expect(frameRuntimeResponse(runtimeSource, `/frame-runtime/${'0'.repeat(64)}.js`).status).toBe(404);
  expect(frameRuntimeResponse('', path).status).toBe(404);
});
