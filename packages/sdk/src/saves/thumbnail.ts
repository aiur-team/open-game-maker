import { REPORT_CAPTURE_MAX_DIMENSION } from '@ogm/contracts/bridge';

import { composeReportFrame, type Bounds, type ReportFramePlan } from './report-frame-worker.js';

function visibleOpacity(element: Element, allowClipped = false): number {
  let opacity = 1;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (
      style.display === 'none' ||
      style.contentVisibility === 'hidden' ||
      Number(style.opacity || 1) === 0 ||
      (node === element && style.visibility !== 'visible')
    )
      return 0;
    if (!allowClipped && style.contentVisibility === 'auto') return -1;
    const zoom = style.getPropertyValue('zoom');
    if (!allowClipped && zoom && zoom !== 'normal' && Number(zoom) !== 1) return -1;
    if (!allowClipped && node !== element && Number(style.opacity || 1) > 0 && Number(style.opacity || 1) < 1)
      return -1;
    if (
      !allowClipped &&
      ((style.cssFloat && style.cssFloat !== 'none') ||
        (style.mixBlendMode && style.mixBlendMode !== 'normal') ||
        style.isolation === 'isolate' ||
        (style.perspective && style.perspective !== 'none') ||
        (style.contain && style.contain !== 'none') ||
        (style.containerType && style.containerType !== 'normal') ||
        (style.transformStyle && style.transformStyle !== 'flat') ||
        (style.backdropFilter && style.backdropFilter !== 'none') ||
        (style.willChange && style.willChange !== 'auto'))
    )
      return -1;
    if (
      !allowClipped &&
      node.parentElement &&
      /^(inline-)?(flex|grid)$/u.test(getComputedStyle(node.parentElement).display) &&
      Number(style.order || 0) !== 0
    )
      return -1;
    if (!allowClipped && node instanceof HTMLCanvasElement) {
      if (style.objectFit && style.objectFit !== 'fill') return -1;
      if (style.backgroundImage && style.backgroundImage !== 'none') return -1;
      const background = style.backgroundColor;
      const solidBackground = background && background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)';
      // Group opacity must apply to the bitmap and its background together.
      if (solidBackground && Number(style.opacity || 1) < 1) return -1;
      // A CSS-sized canvas can paint a background even with no bitmap to sample.
      if (solidBackground && (node.width === 0 || node.height === 0)) return -1;
      // `auto` is the browser's focus ring: after any key press it circles the game's canvas and hides none of it.
      if (!/^(none|auto)?$/u.test(style.outlineStyle ?? '') || !/^(none)?$/u.test(style.boxShadow ?? '')) return -1;
      if (
        [
          style.paddingTop,
          style.paddingRight,
          style.paddingBottom,
          style.paddingLeft,
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
        ].some((value) => Number.parseFloat(value) > 0)
      )
        return -1;
    }
    // Transforms and non-rectangular clips cannot be reproduced safely here.
    if (
      !allowClipped &&
      [style.transform, style.scale, style.rotate, style.translate].some((value) => value && value !== 'none')
    )
      return -1;
    if (
      !allowClipped &&
      ((style.clipPath && style.clipPath !== 'none') ||
        (style.maskImage && style.maskImage !== 'none') ||
        (style.clip && style.clip !== 'auto'))
    )
      return -1;
    if (
      !allowClipped &&
      style.borderRadius &&
      !/^(0(px)?\s*)+$/u.test(style.borderRadius) &&
      (node instanceof HTMLCanvasElement || /hidden|clip/u.test(style.overflow))
    )
      return -1;
    opacity *= Number(style.opacity || 1);
  }
  return opacity;
}

type StackEntry = { element: HTMLElement; z: number; phase: number };

function stackPath(element: HTMLElement): StackEntry[] {
  const path: StackEntry[] = [];
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const z = Number.parseInt(style.zIndex, 10) || 0;
    const hasZ = style.zIndex !== 'auto' && style.zIndex !== '';
    const parentDisplay = node.parentElement ? getComputedStyle(node.parentElement).display : '';
    const positioned =
      hasZ &&
      ((style.position !== 'static' && style.position !== '') || /^(inline-)?(flex|grid)$/u.test(parentDisplay));
    const fixedContext = style.position === 'fixed' || style.position === 'sticky';
    if (
      node === element ||
      positioned ||
      fixedContext ||
      Number(style.opacity || 1) < 1 ||
      (style.transform && style.transform !== 'none')
    ) {
      path.unshift({
        element: node,
        z: positioned ? z : 0,
        phase: positioned || fixedContext || (style.position && style.position !== 'static') ? 1 : 0,
      });
    }
  }
  return path;
}

function compareStack(a: StackEntry[], b: StackEntry[]): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i]!.element === b[i]!.element) i += 1;
  if (i === a.length || i === b.length) return a.length - b.length;
  const first = a[i]!;
  const second = b[i]!;
  return (
    first.z - second.z ||
    first.phase - second.phase ||
    (first.element.compareDocumentPosition(second.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
  );
}

function visibleBounds(element: HTMLElement, rect: DOMRect): Bounds {
  const bounds = {
    left: Math.max(0, rect.left),
    top: Math.max(0, rect.top),
    right: Math.min(innerWidth, rect.right),
    bottom: Math.min(innerHeight, rect.bottom),
  };
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const clipX = /^(hidden|clip|scroll|auto)$/u.test(style.overflowX || style.overflow);
    const clipY = /^(hidden|clip|scroll|auto)$/u.test(style.overflowY || style.overflow);
    if (!clipX && !clipY) continue;
    const clip = parent.getBoundingClientRect();
    const left = clip.left + parent.clientLeft;
    const top = clip.top + parent.clientTop;
    if (clipX) {
      bounds.left = Math.max(bounds.left, left);
      bounds.right = Math.min(bounds.right, left + parent.clientWidth);
    }
    if (clipY) {
      bounds.top = Math.max(bounds.top, top);
      bounds.bottom = Math.min(bounds.bottom, top + parent.clientHeight);
    }
  }
  return bounds;
}

/** Bound the scale of painted effects through each ancestor transform. */
function paintScale(node: Element): number | undefined {
  let scale = 1;
  for (let parent: Element | null = node; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.transform && style.transform !== 'none') {
      try {
        const matrix = new DOMMatrixReadOnly(style.transform);
        if (!matrix.is2D) return undefined;
        scale *= Math.max(1, Math.abs(matrix.a) + Math.abs(matrix.c), Math.abs(matrix.b) + Math.abs(matrix.d));
      } catch {
        return undefined;
      }
    }
    if (style.scale && style.scale !== 'none') {
      const factors = style.scale.split(/\s+/u).map(Number);
      if (factors.some((factor) => !Number.isFinite(factor))) return undefined;
      scale *= Math.max(1, ...factors.map(Math.abs));
    }
    if (style.rotate && style.rotate !== 'none') scale *= 2;
    const zoom = style.getPropertyValue('zoom');
    if (zoom && zoom !== 'normal') {
      const factor = Number(zoom);
      if (!Number.isFinite(factor)) return undefined;
      scale *= Math.max(1, factor);
    }
  }
  return Number.isFinite(scale) ? scale : undefined;
}

/** Bound simple absolute pseudo-elements; decline layouts whose painted area is unknown. */
function pseudoCovers(): Bounds[] | undefined {
  const covers: Bounds[] = [];
  for (const node of [document.documentElement, ...Array.from(document.documentElement.querySelectorAll('*'))]) {
    if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/u.test(node.tagName) || visibleOpacity(node, true) <= 0) continue;
    if (node.shadowRoot || node.tagName.includes('-')) return undefined;
    const owner = getComputedStyle(node);
    if (owner.display === 'list-item' || (owner.textDecorationLine && owner.textDecorationLine !== 'none'))
      return undefined;
    if ((owner.borderImageOutset || '').split(/\s+/u).some((value) => Number.parseFloat(value) > 0)) return undefined;
    if (node instanceof SVGSVGElement && !/^(hidden|clip)$/u.test(owner.overflow)) return undefined;
    if (owner.filter && owner.filter !== 'none') return undefined;
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(node, pseudo);
      if (
        !style.content ||
        style.content === 'none' ||
        style.content === 'normal' ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity || 1) === 0
      )
        continue;
      if (
        style.position !== 'absolute' ||
        owner.position === 'static' ||
        !owner.position ||
        [style.transform, style.scale, style.rotate, style.translate].some((value) => value && value !== 'none')
      )
        return undefined;
      const scale = paintScale(node);
      if (scale === undefined) return undefined;
      const values = [
        style.left,
        style.top,
        style.right,
        style.bottom,
        style.width,
        style.height,
        style.marginLeft,
        style.marginRight,
        style.marginTop,
        style.marginBottom,
      ];
      if (values.some((value) => value && value !== 'auto' && !/^-?\d+(?:\.\d+)?px$/u.test(value))) return undefined;
      const margin =
        scale *
        (2 + paintMargin(style) + values.reduce((sum, value) => sum + Math.abs(Number.parseFloat(value) || 0), 0));
      const rect = node.getBoundingClientRect();
      covers.push({
        left: rect.left - margin,
        top: rect.top - margin,
        right: rect.right + margin,
        bottom: rect.bottom + margin,
      });
    }
  }
  return covers;
}

/** Bound CSS shadow offsets, spread and blur conservatively on every side.
 * A blur radius B is a Gaussian with sigma B/2, invisible past 3 sigma (1.5B); 2B leaves headroom.
 * A translucent shadow hides nothing under it, so only opaque shadows widen the mask. */
function paintMargin(style: CSSStyleDeclaration): number {
  let margin =
    style.outlineStyle && style.outlineStyle !== 'none'
      ? Math.max(0, Number.parseFloat(style.outlineWidth) || 0) +
        Math.max(0, Number.parseFloat(style.outlineOffset) || 0)
      : 0;
  for (const shadows of [style.boxShadow, style.textShadow]) {
    for (const shadow of shadows.split(/,(?![^()]*\))/u)) {
      if (shadowAlpha(shadow) < 1) continue;
      const lengths = Array.from(shadow.matchAll(/(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)px/giu), (match) =>
        Math.abs(Number(match[1])),
      );
      margin = Math.max(margin, (lengths[0] ?? 0) + (lengths[1] ?? 0) + 2 * (lengths[2] ?? 0) + (lengths[3] ?? 0));
    }
  }
  return margin;
}

/** Read a computed shadow's color alpha: rgba(r, g, b, a), color(... / a) or transparent. */
function shadowAlpha(shadow: string): number {
  if (/\btransparent\b/u.test(shadow)) return 0;
  const alpha = /^\s*(?:rgba\((?:[^,()]+,){3}|[a-z-]+\([^()]*\/)\s*(\d*\.?\d+(?:e[+-]?\d+)?)(%?)\s*\)/iu.exec(shadow);
  if (!alpha) return 1;
  return Number(alpha[1]) / (alpha[2] ? 100 : 1);
}

/** Cover DOM-painted regions conservatively; DOM content cannot be flattened into the canvas. */
function domCovers(canvases: HTMLCanvasElement[]): Bounds[] | undefined {
  const covers: Bounds[] = [];
  for (const node of Array.from(document.body.querySelectorAll('*'))) {
    if (node instanceof HTMLCanvasElement) continue;
    if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/u.test(node.tagName) || visibleOpacity(node, true) <= 0) continue;
    const style = getComputedStyle(node);
    const effectMargin = paintMargin(style);
    const scale = effectMargin > 0 ? paintScale(node) : 1;
    if (scale === undefined) return undefined;
    const margin = effectMargin * scale;
    if (canvases.some((canvas) => node.contains(canvas) || canvas.contains(node)) && margin === 0) continue;
    const text = Array.from(node.childNodes).some(
      (child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim(),
    );
    const color = style.backgroundColor;
    const painted =
      text ||
      !/^(DIV|SPAN)$/u.test(node.tagName.toUpperCase()) ||
      (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') ||
      (style.backgroundImage && style.backgroundImage !== 'none') ||
      (style.boxShadow && style.boxShadow !== 'none') ||
      Number.parseFloat(style.borderTopWidth) > 0 ||
      Number.parseFloat(style.borderRightWidth) > 0 ||
      Number.parseFloat(style.borderBottomWidth) > 0 ||
      Number.parseFloat(style.borderLeftWidth) > 0;
    if (text) {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNode(child);
        if (typeof range.getBoundingClientRect !== 'function') return undefined;
        const rect = range.getBoundingClientRect();
        const textScale = paintScale(node);
        if (textScale === undefined) return undefined;
        const stroke = Number.parseFloat(style.getPropertyValue('-webkit-text-stroke-width')) || 0;
        const textMargin = margin + textScale * ((Number.parseFloat(style.fontSize) || 0) + Math.max(0, stroke));
        covers.push({
          left: rect.left - textMargin,
          top: rect.top - textMargin,
          right: rect.right + textMargin,
          bottom: rect.bottom + textMargin,
        });
      }
    }
    if (painted || margin > 0) {
      const rect = node.getBoundingClientRect();
      covers.push({
        left: rect.left - margin,
        top: rect.top - margin,
        right: rect.right + margin,
        bottom: rect.bottom + margin,
      });
    }
  }
  return covers;
}

function hasAmbiguousAncestor(canvas: HTMLCanvasElement): boolean {
  for (let node = canvas.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (/^(relative|absolute)$/u.test(style.position) && (!style.zIndex || style.zIndex === 'auto')) return true;
    const parentDisplay = node.parentElement ? getComputedStyle(node.parentElement).display : '';
    if (/^(inline-)?(flex|grid)$/u.test(parentDisplay) && (!style.zIndex || style.zIndex === 'auto')) return true;
  }
  return false;
}

/** Capture visible canvas layers, keeping unreadable or transparent overlays from hiding the game. */
export function captureSaveThumbnail(): string | undefined {
  const canvas = renderCanvasFrame();
  return canvas && encodeThumbnail(canvas);
}

/** Shrink an already masked report frame into a thumbnail, without reading the page again. */
export function thumbnailFromFrame(frame: ImageBitmap): string | undefined {
  const scale = Math.min(160 / frame.width, 90 / frame.height, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(frame.width * scale));
  canvas.height = Math.max(1, Math.round(frame.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  context.drawImage(frame, 0, 0, canvas.width, canvas.height);
  return encodeThumbnail(canvas);
}

function encodeThumbnail(canvas: HTMLCanvasElement): string | undefined {
  try {
    const image = canvas.toDataURL('image/webp', 0.6);
    return image.length <= 32768 && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/u.test(image) ? image : undefined;
  } catch {
    return undefined;
  }
}

function collectCanvasPlan() {
  if (typeof document === 'undefined' || !document.body || !document.documentElement) return undefined;
  // Top-layer backdrops paint outside their owning element and cannot be bounded
  // from its rectangle. Decline even closed popovers on browsers without a
  // reliable way to inspect their top-layer state.
  if (document.fullscreenElement || document.querySelector('dialog[open], [popover]')) return undefined;
  const pseudoMasks = pseudoCovers();
  if (!pseudoMasks) return undefined;
  const candidates = Array.from(document.querySelectorAll('canvas')).map((canvas, order) => ({
    canvas,
    order,
    rect: canvas.getBoundingClientRect(),
    stack: stackPath(canvas),
    opacity: visibleOpacity(canvas),
    bounds: visibleBounds(canvas, canvas.getBoundingClientRect()),
  }));
  // An unsupported foreground canvas could obscure pixels in a lower layer.
  if (candidates.some(({ opacity }) => opacity < 0)) return undefined;
  const layers = candidates
    .filter(
      ({ canvas, rect, bounds, opacity }) =>
        canvas.width > 0 &&
        canvas.height > 0 &&
        rect.width > 0 &&
        rect.height > 0 &&
        opacity > 0 &&
        bounds.right > bounds.left &&
        bounds.bottom > bounds.top,
    )
    .sort((a, b) => compareStack(a.stack, b.stack) || a.order - b.order);
  if (!layers.length) return undefined;
  if (layers.length > 1 && layers.some(({ canvas }) => hasAmbiguousAncestor(canvas))) return undefined;
  const normalDisplays = new Set(
    layers
      .map(({ canvas }) => getComputedStyle(canvas))
      .filter((style) => !style.position || style.position === 'static')
      .map((style) => style.display),
  );
  if (normalDisplays.size > 1) return undefined;
  const left = Math.min(...layers.map(({ bounds }) => bounds.left));
  const top = Math.min(...layers.map(({ bounds }) => bounds.top));
  const width = Math.max(...layers.map(({ bounds }) => bounds.right)) - left;
  const height = Math.max(...layers.map(({ bounds }) => bounds.bottom)) - top;
  const domMasks = domCovers(layers.map(({ canvas }) => canvas));
  if (!domMasks) return undefined;
  return { layers, left, top, width, height, covers: [...pseudoMasks, ...domMasks] };
}

/** Snapshot the game before compositing clears non-preserved WebGL buffers. */
export async function snapshotReportFrame(): Promise<ImageBitmap | undefined> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return undefined;
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') {
    // Keep masked thumbnail-sized history on browsers without a worker compositor.
    const canvas = renderCanvasFrame();
    return canvas ? createImageBitmap(canvas).catch(() => undefined) : undefined;
  }
  const plan = collectCanvasPlan();
  if (!plan) return undefined;
  const { layers, left, top, width, height, covers } = plan;
  // Bound native-size allocations before requesting any bitmaps.
  if (layers.length > 8 || layers.reduce((pixels, { canvas }) => pixels + canvas.width * canvas.height, 0) > 16_000_000)
    return undefined;
  const scale = Math.min(
    REPORT_CAPTURE_MAX_DIMENSION / width,
    REPORT_CAPTURE_MAX_DIMENSION / height,
    window.devicePixelRatio || 1,
    2,
  );
  // Copy the layout and start each source snapshot in the same turn. Only the
  // worker draws or reads back those snapshots, using these incident-time masks.
  const geometry = layers.map(
    ({ canvas, rect, bounds, opacity }): Omit<ReportFramePlan['layers'][number], 'image'> => ({
      source: [
        ((bounds.left - rect.left) * canvas.width) / rect.width,
        ((bounds.top - rect.top) * canvas.height) / rect.height,
        ((bounds.right - bounds.left) * canvas.width) / rect.width,
        ((bounds.bottom - bounds.top) * canvas.height) / rect.height,
      ],
      bounds,
      opacity,
      background: getComputedStyle(canvas).backgroundColor,
    }),
  );
  const snapshots = await Promise.allSettled(layers.map(async ({ canvas }) => createImageBitmap(canvas)));
  const images = snapshots.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  try {
    if (images.length !== layers.length) return undefined;
    return await composeReportFrame({
      left,
      top,
      width,
      height,
      scale,
      covers,
      layers: geometry.map((layer, index) => ({ ...layer, image: images[index]! })),
    });
  } finally {
    for (const image of images) image.close();
  }
}

function renderCanvasFrame(): HTMLCanvasElement | undefined {
  const plan = collectCanvasPlan();
  if (!plan) return undefined;
  const { layers, left, top, width, height, covers } = plan;
  const scale = Math.min(160 / width, 90 / height, 1);
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(width * scale));
  output.height = Math.max(1, Math.round(height * scale));
  const context = output.getContext('2d');
  if (!context) return undefined;
  let hasColor = false;
  for (const { canvas, rect, bounds, opacity } of layers) {
    try {
      const layer = document.createElement('canvas');
      layer.width = Math.max(1, Math.round((bounds.right - bounds.left) * scale));
      layer.height = Math.max(1, Math.round((bounds.bottom - bounds.top) * scale));
      const layerContext = layer.getContext('2d');
      if (!layerContext) return undefined;
      // Avoid sampling pixels just outside a visible clipping edge.
      layerContext.imageSmoothingEnabled = false;
      layerContext.drawImage(
        canvas,
        ((bounds.left - rect.left) * canvas.width) / rect.width,
        ((bounds.top - rect.top) * canvas.height) / rect.height,
        ((bounds.right - bounds.left) * canvas.width) / rect.width,
        ((bounds.bottom - bounds.top) * canvas.height) / rect.height,
        0,
        0,
        layer.width,
        layer.height,
      );
      const pixels = layerContext.getImageData(0, 0, layer.width, layer.height).data;
      const visible = pixels.some((value, index) => index % 4 === 3 && value !== 0);
      // A discarded WebGL buffer can be opaque black when alpha is disabled.
      const black =
        pixels[0] === 0 &&
        pixels[1] === 0 &&
        pixels[2] === 0 &&
        pixels.every((value, index) => value === pixels[index % 4]);
      // A canvas's solid CSS background paints below its bitmap and can hide lower layers.
      context.globalAlpha = opacity;
      context.fillStyle = getComputedStyle(canvas).backgroundColor;
      const backgroundLeft = Math.floor((bounds.left - left) * scale);
      const backgroundTop = Math.floor((bounds.top - top) * scale);
      context.fillRect(
        backgroundLeft,
        backgroundTop,
        Math.ceil((bounds.right - left) * scale) - backgroundLeft,
        Math.ceil((bounds.bottom - top) * scale) - backgroundTop,
      );
      if (!visible) continue;
      hasColor ||= !black;
      context.drawImage(layer, (bounds.left - left) * scale, (bounds.top - top) * scale);
    } catch {
      // An unreadable layer might hide another layer's pixels.
      return undefined;
    }
  }
  if (!hasColor) return undefined;
  // Mask painted HTML conservatively even when it is behind a canvas. This can
  // hide extra pixels, but never exposes a canvas area obscured by that element.
  context.globalAlpha = 1;
  context.fillStyle = '#000';
  for (const cover of covers) {
    context.fillRect(
      (cover.left - left) * scale - 1,
      (cover.top - top) * scale - 1,
      (cover.right - cover.left) * scale + 2,
      (cover.bottom - cover.top) * scale + 2,
    );
  }
  try {
    if (covers.length) {
      const pixels = context.getImageData(0, 0, output.width, output.height).data;
      if (pixels.every((value, index) => index % 4 === 3 || value === 0)) return undefined;
    }
    return output;
  } catch {
    return undefined;
  }
}

/** Sample after game frame callbacks, before the browser composites a non-preserved WebGL buffer. */
export function createSaveThumbnailCache(options: {
  onFrame(callback: () => void): () => void;
  capture?: () => string | undefined;
  now?: () => number;
}) {
  const capture = options.capture ?? captureSaveThumbnail;
  const now = options.now ?? (() => performance.now());
  let lastCapture = -Infinity;
  let frozenAt: number | undefined;
  let current: string | undefined;
  const history: { at: number; image: string }[] = [];
  const historyLimit = 13;
  let queued = false;
  let disposed = false;
  const stop = options.onFrame(() => {
    const time = now();
    if (frozenAt !== undefined || queued || time - lastCapture < 1_000) return;
    queued = true;
    lastCapture = time;
    queueMicrotask(() => {
      queued = false;
      if (disposed || frozenAt !== undefined) return;
      current = capture();
      if (current) {
        const capturedAt = now();
        history.push({ at: capturedAt, image: current });
        while (history.length > historyLimit) history.shift();
      }
    });
  });
  return {
    current: (after?: number) =>
      after === undefined || (history.at(-1)?.at ?? -Infinity) > after ? current : undefined,
    atOffset: (offsetMs: 0 | 5_000 | 10_000) => {
      if (history.length === 0) return undefined;
      const target = (frozenAt ?? now()) - offsetMs;
      const sample = history.filter((item) => item.at <= target).at(-1);
      return sample && target - sample.at <= 2_500 ? sample : undefined;
    },
    pause: () => {
      if (frozenAt !== undefined) return;
      frozenAt = now();
    },
    resume: () => {
      frozenAt = undefined;
    },
    dispose: () => {
      disposed = true;
      stop();
    },
  };
}
