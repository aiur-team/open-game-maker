import { createContext, runInContext, type Context } from 'node:vm';
import { expect, it, vi } from 'vitest';

import { ENTRY_AUDIO } from '../src/entry-audio.js';
import { FRAME_OBSERVER } from '../src/frame-observer.js';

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
