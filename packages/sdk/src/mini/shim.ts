import { createBitmapText, type BitmapFontDefinition } from './bitmap-font.js';
import { blockedGlobals, blockedNavigator, guardSurface, maxImageEdge, maxSaveDepth, unavailable } from './subset.js';

export type { BitmapFontDefinition } from './bitmap-font.js';

const contextName = 'CanvasRenderingContext2D';
const isInteger = Number.isInteger as (value: unknown) => value is number;
const solidColor =
  /^(?:#[\da-f]{3}|#[\da-f]{6}|#[\da-f]{8}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*(?:\d+(?:\.\d+)?|\.\d+)\s*\))$/i;

function integerError(api: string): TypeError {
  return new TypeError(`mini subset: ${api} requires integer coordinates or scales`);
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
  get2D?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null,
) {
  raw.imageSmoothingEnabled = false;
  raw.globalCompositeOperation = 'source-over';
  const text = createBitmapText(raw, makeCanvas, get2D);
  const Bitmap = raw.canvas.ownerDocument.defaultView?.ImageBitmap;
  function requireOpenBitmap(image: ImageBitmap): void {
    if (!Bitmap || !(image instanceof Bitmap) || image.width === 0) {
      throw new TypeError('mini subset: drawImage requires an open bitmap');
    }
  }

  let saveDepth = 0;
  const context: MiniContext = {
    drawImage(image, a, b, c?: number, d?: number, e?: number, f?: number, g?: number, h?: number) {
      if (!isInteger(a) || !isInteger(b)) throw integerError('drawImage');
      switch (arguments.length) {
        case 3:
          requireOpenBitmap(image);
          raw.drawImage(image, a, b);
          return;
        case 5:
          if (!isInteger(c) || !isInteger(d)) throw integerError('drawImage');
          requireOpenBitmap(image);
          requireIntegerScale(c, d, image.width, image.height);
          raw.drawImage(image, a, b, c, d);
          return;
        case 9:
          if (!isInteger(c) || !isInteger(d) || !isInteger(e) || !isInteger(f) || !isInteger(g) || !isInteger(h))
            throw integerError('drawImage');
          requireOpenBitmap(image);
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
export function createMiniContext(raw: CanvasRenderingContext2D): MiniContext {
  return wrapContext(raw, () => raw.canvas.ownerDocument.createElement('canvas')).context;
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
const blockedGlobalFamilies = /^(?:WebGL|CSS|StyleSheet|FontFace|HTML.*Element$|SVG.*Element$|.*Canvas)/;
// Native fetch reads bundle files. Browser fetch performs network requests.
const blockedBrowserGlobals = new Set([...blockedGlobals, 'fetch']);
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
  for (const key of blockedBrowserGlobals) blockProperty(view, key, key);
  for (const key of Object.getOwnPropertyNames(view)) {
    if (!blockedBrowserGlobals.has(key) && blockedGlobalFamilies.test(key)) blockProperty(view, key, key);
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
  for (const key of blockedNavigator) {
    blockProperty(view.navigator, key, `navigator.${key}`);
  }
}

async function checkPng(blob: Blob, path: string): Promise<void> {
  const header = new DataView(await blob.slice(0, 24).arrayBuffer());
  if (
    header.byteLength < 24 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  ) {
    throw new TypeError(`mini subset: loadImage ${path} must contain a PNG image`);
  }
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (width > maxImageEdge || height > maxImageEdge) {
    throw new RangeError(`mini subset: loadImage ${path} is ${width}x${height} and exceeds ${maxImageEdge} px`);
  }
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
  const root = URL.parse(bundleUrl ?? '.', document.baseURI);
  if (
    (bundleUrl !== undefined && !root) ||
    (root &&
      ((root.protocol !== 'http:' && root.protocol !== 'https:') ||
        root.origin !== view.origin ||
        !root.pathname.endsWith('/') ||
        root.search ||
        root.hash))
  ) {
    throw new TypeError('mini subset: the bundle URL must be a same-origin HTTP(S) directory');
  }

  const getContext = view.HTMLCanvasElement.prototype.getContext;
  const get2D = (target: HTMLCanvasElement) => getContext.call(target, '2d') as CanvasRenderingContext2D | null;
  const raw = get2D(canvas);
  if (!raw) throw unavailable("canvas.getContext('2d')");
  const createElement = document.createElement.bind(document);
  const fetch = view.fetch.bind(view);
  const decode = view.createImageBitmap.bind(view);
  const wrapped = wrapContext(raw, () => createElement('canvas'), get2D);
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
    registerBitmapFont: wrapped.registerBitmapFont,
    async loadImage(path: string) {
      if (typeof path !== 'string' || !/^[\w.-][\w./-]*\.png$/i.test(path) || path.split('/').includes('..')) {
        throw new TypeError('mini subset: loadImage requires a bundle-relative PNG path');
      }
      if (!root) throw new TypeError('mini subset: loadImage needs a bundle URL');
      const response = await fetch(new URL(path, root), { mode: 'same-origin', redirect: 'error' });
      if (!response.ok) throw new Error(`mini subset: loadImage ${path} failed with HTTP ${response.status}`);
      const blob = await response.blob();
      await checkPng(blob, path);
      try {
        return await decode(blob);
      } catch {
        throw new TypeError(`mini subset: loadImage ${path} has invalid PNG pixels`);
      }
    },
  });
}
