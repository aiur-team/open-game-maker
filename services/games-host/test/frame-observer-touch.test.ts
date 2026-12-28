import { createContext, runInContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

import { FRAME_OBSERVER } from '../src/frame-observer.js';

it('reports a touchscreen press from an unmodified game to its parent', () => {
  const listeners = new Map<string, (event: { pointerType: string }) => void>();
  const postMessage = vi.fn();
  const context = createContext({
    HTMLCanvasElement: class {},
    getComputedStyle: () => ({}),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    document: { addEventListener: vi.fn() },
    addEventListener: (name: string, listener: (event: { pointerType: string }) => void) =>
      listeners.set(name, listener),
    parent: { postMessage },
  });
  runInContext('globalThis.window = globalThis', context);
  runInContext(FRAME_OBSERVER, context);
  listeners.get('pointerdown')?.({ pointerType: 'mouse' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.other.v1', mouse: true }, '*');
  listeners.get('pointerdown')?.({ pointerType: 'touch' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.touch.v1' }, '*');
  listeners.get('keydown')?.({ pointerType: '' });
  expect(postMessage).toHaveBeenLastCalledWith({ type: 'ogm.frame.other.v1' }, '*');
});
