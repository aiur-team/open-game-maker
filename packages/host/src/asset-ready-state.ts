import { installCanvasWebp } from './canvas-webp.js';

/** Present the reconstructed document lifecycle to game scripts, and the canvas they expect, before the first runs. */
export function installAssetReadyState(doc: Document): {
  interactive(): void;
  complete(): void;
  dispose(): void;
} {
  installCanvasWebp();
  const previous = Object.getOwnPropertyDescriptor(doc, 'readyState');
  let state: DocumentReadyState = 'loading';
  let disposed = false;
  const get = () => state;
  Object.defineProperty(doc, 'readyState', { configurable: true, enumerable: true, get });
  const advance = (next: DocumentReadyState) => {
    if (disposed) return;
    state = next;
    doc.dispatchEvent(new Event('readystatechange'));
  };
  return {
    interactive: () => advance('interactive'),
    complete: () => advance('complete'),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (Object.getOwnPropertyDescriptor(doc, 'readyState')?.get !== get) return;
      if (previous) Object.defineProperty(doc, 'readyState', previous);
      else Reflect.deleteProperty(doc, 'readyState');
    },
  };
}
