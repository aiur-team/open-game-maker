import type { OwnedDataFile } from '../owned-data/validation.js';
import { mountOwnedData } from '../owned-data/workerfs.js';
import { mountOpenRCT2OwnedData } from './owned-data.js';

export { mountOpenRCT2OwnedData } from './owned-data.js';

type WorkerCanvas = OffscreenCanvas & {
  id: string;
  style: Record<string, string>;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
};
type WorkerScope = Record<string, unknown>;

/** Install the browser globals expected by the pinned SDL build inside a disposable worker. */
export function installOpenRCT2WorkerGlobals(canvas: OffscreenCanvas, options?: { audioContext?: () => AudioContext }) {
  const scope = globalThis as unknown as WorkerScope;
  const workerScope = scope.WorkerGlobalScope;
  if (
    typeof workerScope !== 'function' ||
    !(scope instanceof workerScope) ||
    typeof scope.FileReaderSync !== 'function' ||
    !scope.navigator ||
    typeof scope.navigator !== 'object' ||
    typeof scope.document !== 'undefined' ||
    canvas.width < 1 ||
    canvas.height < 1
  ) {
    throw new Error('OpenRCT2 requires a dedicated worker and a nonempty canvas');
  }
  const surface = canvas as WorkerCanvas;
  surface.id = 'canvas';
  surface.style = {};
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: canvas.width, height: canvas.height });
  const document = Object.assign(new EventTarget(), {
    getElementById: (id: string) => (id === 'canvas' ? canvas : null),
    querySelector: (selector: string) => (selector === '#canvas' ? canvas : null),
    createElement(tag: string) {
      if (tag !== 'canvas') throw new Error('OpenRCT2 worker cannot create this element');
      const cursor = new OffscreenCanvas(1, 1) as OffscreenCanvas & { toDataURL(): string };
      // Cursor images cannot be synchronously encoded by OffscreenCanvas; the host keeps its default cursor.
      cursor.toDataURL = () => 'data:,';
      return cursor;
    },
  });
  scope.window = scope;
  scope.document = document;
  scope.screen = {
    get width() {
      return canvas.width;
    },
    get height() {
      return canvas.height;
    },
  };
  Object.defineProperty(scope, 'innerWidth', { configurable: true, get: () => canvas.width });
  Object.defineProperty(scope, 'innerHeight', { configurable: true, get: () => canvas.height });
  scope.devicePixelRatio = 1;
  scope.alert = () => {
    throw new Error('OpenRCT2 could not initialize');
  };
  Object.defineProperty(scope.navigator, 'getGamepads', { configurable: true, value: () => [] });

  // SDL expects a worker-compatible context. If it cannot be created, native OpenRCT2 uses its dummy audio context.
  const ctor = scope.AudioContext ?? scope.webkitAudioContext;
  try {
    const audio =
      options?.audioContext?.() ?? (typeof ctor === 'function' ? new (ctor as new () => AudioContext)() : undefined);
    if (audio)
      scope.AudioContext = function () {
        return audio;
      };
    else Reflect.deleteProperty(scope, 'AudioContext');
  } catch {
    Reflect.deleteProperty(scope, 'AudioContext');
    Reflect.deleteProperty(scope, 'webkitAudioContext');
  }

  const withoutDocument = <T>(operation: () => T): T => {
    if (scope.document !== document) throw new Error('OpenRCT2 worker environment changed');
    // The existing WORKERFS guard requires document to be absent even for an emulated worker document.
    Reflect.deleteProperty(scope, 'document');
    try {
      return operation();
    } finally {
      scope.document = document;
    }
  };
  return {
    mountOwnedData(
      fs: Parameters<typeof mountOpenRCT2OwnedData>[0],
      workerFs: unknown,
      files: readonly OwnedDataFile[],
    ) {
      return withoutDocument(() => mountOpenRCT2OwnedData(fs, workerFs, files));
    },
    mountRuntimeData(
      fs: Parameters<typeof mountOpenRCT2OwnedData>[0],
      workerFs: unknown,
      files: readonly OwnedDataFile[],
    ) {
      return withoutDocument(() =>
        mountOwnedData(fs, {
          workerFs,
          mount: '/OpenRCT2',
          files,
          maxBytes: 1024 ** 3,
          savePaths: ['/persistent'],
        }),
      );
    },
  };
}
