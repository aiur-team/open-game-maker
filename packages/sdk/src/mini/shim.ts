import { createBitmapText, type BitmapFontDefinition } from './bitmap-font.js';
import { guardSurface, maxImageEdge, maxSaveDepth, unavailable } from './subset.js';

export type { BitmapFontDefinition } from './bitmap-font.js';

const contextName = 'CanvasRenderingContext2D';
const isInteger = Number.isInteger as (value: unknown) => value is number;
const solidColor =
  /^(?:#[\da-f]{3}|#[\da-f]{6}|#[\da-f]{8}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)\s*\))$/i;

function integerError(api: string): TypeError {
  return new TypeError(`mini subset: ${api} requires integer coordinates or scales`);
}

function closedBitmapError(): TypeError {
  return new TypeError('mini subset: drawImage requires an open bitmap');
}

function requireIntegerScale(dw: number, dh: number, sw: number, sh: number): void {
  if (dw === 0 || dh === 0 || !isInteger(dw / sw) || !isInteger(dh / sh)) {
    throw new TypeError(
      'mini subset: drawImage destination size requires nonzero integer multiples of the source size',
    );
  }
}

export interface MiniContext {
  drawImage(image: ImageBitmap, dx: number, dy: number): void;
  drawImage(image: ImageBitmap, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(
    image: ImageBitmap,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  save(): void;
  restore(): void;
  fillStyle: string;
  font: string;
  textAlign: 'start' | 'left' | 'center' | 'right';
  textBaseline: 'top' | 'alphabetic' | 'middle';
  globalAlpha: number;
  globalCompositeOperation: 'source-over';
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  imageSmoothingEnabled: false;
}

function wrapContext(
  raw: CanvasRenderingContext2D,
  makeCanvas: () => HTMLCanvasElement,
  bitmaps: WeakSet<ImageBitmap>,
  get2D?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null,
) {
  raw.imageSmoothingEnabled = false;
  raw.globalCompositeOperation = 'source-over';
  const text = createBitmapText(raw, makeCanvas, get2D);
  let saveDepth = 0;
  const context: MiniContext = {
    drawImage(image, a, b, c?: number, d?: number, e?: number, f?: number, g?: number, h?: number) {
      if (!bitmaps.has(image)) throw new TypeError('mini subset: drawImage needs a bitmap from loadImage()');
      const integerPosition = isInteger(a) && isInteger(b);
      if (arguments.length === 3 && integerPosition) {
        // Canvas2D rejects detached bitmaps. Read the native width only when a draw fails.
        try {
          raw.drawImage(image, a, b);
        } catch (error) {
          if (image.width === 0) throw closedBitmapError();
          throw error;
        }
        return;
      }
      const width = image.width;
      if (width === 0) throw closedBitmapError();
      if (!integerPosition) throw integerError('drawImage');
      switch (arguments.length) {
        case 5:
          if (!isInteger(c) || !isInteger(d)) throw integerError('drawImage');
          requireIntegerScale(c, d, width, image.height);
          raw.drawImage(image, a, b, c, d);
          return;
        case 9:
          if (!isInteger(c) || !isInteger(d) || !isInteger(e) || !isInteger(f) || !isInteger(g) || !isInteger(h))
            throw integerError('drawImage');
          requireIntegerScale(g, h, c, d);
          raw.drawImage(image, a, b, c, d, e, f, g, h);
          return;
        default:
          throw new TypeError('mini subset: drawImage requires 3, 5 or 9 arguments');
      }
    },
    fillRect(x, y, width, height) {
      if (!isInteger(x) || !isInteger(y) || !isInteger(width) || !isInteger(height)) throw integerError('fillRect');
      raw.fillRect(x, y, width, height);
    },
    clearRect(x, y, width, height) {
      if (!isInteger(x) || !isInteger(y) || !isInteger(width) || !isInteger(height)) throw integerError('clearRect');
      raw.clearRect(x, y, width, height);
    },
    fillText(value, x, y) {
      if (arguments.length !== 3) throw new TypeError('mini subset: fillText requires 3 arguments');
      text.fillText(value, x, y);
    },
    save() {
      if (saveDepth === maxSaveDepth) throw new RangeError(`mini subset: save() depth ${maxSaveDepth} exceeded`);
      raw.save();
      text.save();
      saveDepth++;
    },
    restore() {
      if (saveDepth === 0) return;
      raw.restore();
      text.restore();
      saveDepth--;
    },
    get fillStyle() {
      return String(raw.fillStyle);
    },
    set fillStyle(value) {
      if (typeof value !== 'string' || !solidColor.test(value)) throw unavailable(`${contextName}.fillStyle`);
      raw.fillStyle = value;
    },
    get font() {
      return text.font;
    },
    set font(value) {
      text.font = value;
    },
    get textAlign() {
      return text.textAlign;
    },
    set textAlign(value) {
      text.textAlign = value;
    },
    get textBaseline() {
      return text.textBaseline;
    },
    set textBaseline(value) {
      text.textBaseline = value;
    },
    get globalAlpha() {
      return raw.globalAlpha;
    },
    set globalAlpha(value) {
      if (typeof value === 'number' && value >= 0 && value <= 1) raw.globalAlpha = value;
    },
    get globalCompositeOperation() {
      return 'source-over' as const;
    },
    set globalCompositeOperation(value) {
      if (value !== 'source-over') throw unavailable(`${contextName}.globalCompositeOperation`);
    },
    translate(x, y) {
      if (!isInteger(x) || !isInteger(y)) throw integerError('translate');
      raw.translate(x, y);
    },
    scale(x, y) {
      if (!isInteger(x) || !isInteger(y)) throw integerError('scale');
      raw.scale(x, y);
    },
    get imageSmoothingEnabled() {
      return false as const;
    },
    set imageSmoothingEnabled(value) {
      if (value !== false) throw unavailable(`${contextName}.imageSmoothingEnabled`);
    },
  };
  return { context: guardSurface(context, contextName), registerBitmapFont: text.register };
}

/** Wrap a fresh host 2D context. Browser globals are guarded by installMiniRealm. */
export function createMiniContext(raw: CanvasRenderingContext2D, bitmaps: WeakSet<ImageBitmap>): MiniContext {
  return wrapContext(raw, () => raw.canvas.ownerDocument.createElement('canvas'), bitmaps).context;
}

export interface MiniCanvas {
  readonly width: number;
  readonly height: number;
  getContext(kind: '2d'): MiniContext;
}

export interface MiniRealm {
  readonly canvas: MiniCanvas;
  loadImage(path: string): Promise<ImageBitmap>;
  registerBitmapFont(definition: BitmapFontDefinition, atlas: ImageBitmap): void;
}

const installed = new WeakSet<Document>();
const blockedGlobalFamilies = /^(?:WebGL|GPU|CSS|StyleSheet|FontFace|HTML.*Element$|SVG.*Element$|.*Canvas)/;
const blockedGlobals = new Set([
  'WebAssembly',
  'getComputedStyle',
  'Path2D',
  'ImageData',
  'Image',
  'createImageBitmap',
  'Audio',
  'Document',
  'XMLDocument',
  'DocumentFragment',
  'DocumentType',
  'Element',
  'Node',
  'Text',
  'Comment',
  'Option',
  'Range',
  'Selection',
  'DOMParser',
  'DOMImplementation',
  'XMLSerializer',
  'XMLHttpRequest',
  'fetch',
  'WebSocket',
  'WebTransport',
  'EventSource',
  'RTCPeerConnection',
  'Worker',
  'SharedWorker',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
]);
const bridgeDocument = new Set(['referrer', 'hidden', 'visibilityState', 'addEventListener', 'removeEventListener']);

function blockProperty(target: object, property: string, api: string): void {
  const reject = () => {
    throw unavailable(api);
  };
  Object.defineProperty(target, property, { get: reject, set: reject });
}

function guardDocument(document: Document): void {
  for (
    let type = Object.getPrototypeOf(document);
    type && type !== Object.prototype;
    type = Object.getPrototypeOf(type)
  ) {
    for (const key of Object.getOwnPropertyNames(type)) {
      if (!bridgeDocument.has(key) && key !== 'pointerLockElement' && !Object.hasOwn(document, key))
        blockProperty(document, key, `document.${key}`);
    }
  }
  Object.defineProperty(document, 'pointerLockElement', { value: null });
}

function guardWindow(view: Window & typeof globalThis): void {
  for (const key of Object.getOwnPropertyNames(view)) {
    if (blockedGlobals.has(key) || blockedGlobalFamilies.test(key)) blockProperty(view, key, key);
  }
  const { timeOrigin } = view.performance;
  const now = view.performance.now.bind(view.performance);
  Object.defineProperty(view, 'performance', { value: guardSurface({ now, timeOrigin }, 'performance') });
  Object.defineProperty(view, 'matchMedia', {
    value(query: string) {
      if (query !== '(prefers-reduced-motion: reduce)') throw unavailable('matchMedia');
      return { matches: false, addEventListener() {}, removeEventListener() {} };
    },
  });
  Object.defineProperty(view.navigator, 'getGamepads', {
    value: () => [],
    configurable: false,
    writable: false,
  });
  for (const key of ['gpu', 'sendBeacon', 'serviceWorker']) {
    if (key in view.navigator) blockProperty(view.navigator, key, `navigator.${key}`);
  }
}

async function preparePng(blob: Blob, path: string): Promise<Blob> {
  const bytes = new DataView(await blob.arrayBuffer());
  if (
    bytes.byteLength < 24 ||
    bytes.getUint32(0) !== 0x89504e47 ||
    bytes.getUint32(4) !== 0x0d0a1a0a ||
    bytes.getUint32(8) !== 13 ||
    bytes.getUint32(12) !== 0x49484452
  ) {
    throw new TypeError(`mini subset: loadImage ${path} must contain a PNG image`);
  }
  const width = bytes.getUint32(16);
  const height = bytes.getUint32(20);
  if (width > maxImageEdge || height > maxImageEdge) {
    throw new RangeError(`mini subset: loadImage ${path} is ${width}x${height} and exceeds ${maxImageEdge} px`);
  }

  // Chromium applies eXIf orientation independently of color conversion. The Mini decoder uses encoded pixels.
  const chunkOverhead = 12; // Length, type, CRC.
  for (let offset = 8; offset + chunkOverhead <= bytes.byteLength;) {
    const end = offset + chunkOverhead + bytes.getUint32(offset);
    if (end > bytes.byteLength) break;
    const type = bytes.getUint32(offset + 4);
    if (type === 0x65584966) return new Blob([blob.slice(0, offset), blob.slice(end)], { type: blob.type }); // eXIf
    if (type === 0x49454e44) break; // IEND
    offset = end;
  }
  return blob;
}

/** Install before evaluating a trusted Mini entry, in its own fresh browser frame. */
export function installMiniRealm(
  canvas: HTMLCanvasElement,
  { bundleUrl }: { bundleUrl?: string | URL } = {},
): MiniRealm {
  const document = canvas.ownerDocument;
  if (installed.has(document)) throw new TypeError('mini subset: only one canvas can be installed per frame');
  const view = document.defaultView;
  if (!view) throw new TypeError('mini subset: the canvas needs a browser frame');
  const opaqueOrigin = view.origin === 'null';
  const pageOrigin = opaqueOrigin ? view.location.origin : view.origin;
  const root = URL.parse(bundleUrl ?? '.', document.baseURI);
  if (
    (bundleUrl !== undefined && !root) ||
    (root &&
      ((root.protocol !== 'http:' && root.protocol !== 'https:') ||
        root.origin !== pageOrigin ||
        root.username ||
        root.password ||
        !root.pathname.endsWith('/') ||
        root.search ||
        root.hash))
  ) {
    throw new TypeError(
      'mini subset: the bundle URL must be a same-origin HTTP(S) directory with no credentials, query, or fragment',
    );
  }

  const imageRequest: RequestInit = opaqueOrigin
    ? { mode: 'cors', credentials: 'omit', redirect: 'error' }
    : { mode: 'same-origin', redirect: 'error' };
  const getContext = view.HTMLCanvasElement.prototype.getContext;
  const get2D = (target: HTMLCanvasElement) => getContext.call(target, '2d') as CanvasRenderingContext2D | null;
  const raw = get2D(canvas);
  if (!raw) throw unavailable("canvas.getContext('2d')");
  const createElement = document.createElement.bind(document);
  const fetch = view.fetch.bind(view);
  const decode = view.createImageBitmap.bind(view);
  const bitmaps = new WeakSet<ImageBitmap>();
  const wrapped = wrapContext(raw, () => createElement('canvas'), bitmaps, get2D);
  const miniCanvas = guardSurface<MiniCanvas>(
    {
      width: canvas.width,
      height: canvas.height,
      getContext(kind) {
        if (kind !== '2d') throw unavailable(`canvas.getContext('${String(kind)}')`);
        return wrapped.context;
      },
    },
    'canvas',
  );

  Object.defineProperty(view.HTMLCanvasElement.prototype, 'getContext', {
    value(this: HTMLCanvasElement, kind: '2d') {
      if (this !== canvas) throw unavailable('HTMLCanvasElement.getContext');
      return miniCanvas.getContext(kind);
    },
  });
  guardDocument(document);
  guardWindow(view);
  installed.add(document);
  return Object.freeze({
    canvas: miniCanvas,
    registerBitmapFont(definition: BitmapFontDefinition, atlas: ImageBitmap) {
      if (!bitmaps.has(atlas)) {
        throw new TypeError('mini subset: registerBitmapFont() needs a bitmap from loadImage()');
      }
      wrapped.registerBitmapFont(definition, atlas);
    },
    async loadImage(path: string) {
      const segments = typeof path === 'string' ? path.split('/') : [];
      if (
        !segments[0] ||
        !path.toLowerCase().endsWith('.png') ||
        segments.some((segment) => segment === '..' || /[^ -~]|[\\:*?"<>|]/.test(segment))
      ) {
        throw new TypeError('mini subset: loadImage requires a bundle-relative PNG path');
      }
      if (!root) throw new TypeError('mini subset: loadImage needs a bundle URL');
      const response = await fetch(new URL(segments.map(encodeURIComponent).join('/'), root), imageRequest);
      if (!response.ok) throw new Error(`mini subset: loadImage ${path} failed with HTTP ${response.status}`);
      const blob = await preparePng(await response.blob(), path);
      const bitmap = await decode(blob, { colorSpaceConversion: 'none' }).catch((cause: unknown) => {
        throw new TypeError(`mini subset: loadImage ${path} has invalid PNG pixels`, { cause });
      });
      bitmaps.add(bitmap);
      return bitmap;
    },
  });
}
