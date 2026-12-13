import type { CDPSession, Frame, Page } from 'playwright';

type RealmSample = { glyphPx: number | null; decodedImagesBytes: number; decodedAudioBytes: number };

declare global {
  interface Window {
    __ogmProfileSample?: () => RealmSample;
  }
}

/** Serialized by Playwright. Records numeric measurements without retaining the game's text or media. */
export function installProfileProbe(): void {
  let canvasGlyphPx: number | null = null;
  const textContext = document.createElement('canvas').getContext('2d');
  const ImageElement = HTMLImageElement;
  const measured = new Set<string>();
  const buffers: WeakRef<AudioBuffer>[] = [];
  const seen = new WeakSet<AudioBuffer>();
  type Image = HTMLImageElement | ImageBitmap;
  const images: WeakRef<Image>[] = [];
  const seenImages = new WeakSet<Image>();
  const trackImage = (image: Image): void => {
    if (seenImages.has(image)) return;
    seenImages.add(image);
    images.push(new WeakRef(image));
  };
  const track = (buffer: AudioBuffer): AudioBuffer => {
    if (!seen.has(buffer)) {
      seen.add(buffer);
      buffers.push(new WeakRef(buffer));
    }
    return buffer;
  };
  const measure = (context: CanvasRenderingContext2D, text: string, scale: number) => {
    for (const glyph of new Set(text.slice(0, 256))) {
      if (!/[\p{L}\p{N}]/u.test(glyph)) continue;
      const key = `${context.font}:${scale}:${glyph}`;
      if (measured.has(key)) continue;
      if (measured.size < 1024) measured.add(key);
      const bounds = context.measureText(glyph);
      const height = (bounds.actualBoundingBoxAscent + bounds.actualBoundingBoxDescent) * scale;
      if (height > 0) canvasGlyphPx = Math.min(canvasGlyphPx ?? Infinity, height);
    }
  };
  const wrapText = (method: 'fillText' | 'strokeText') => {
    const original = CanvasRenderingContext2D.prototype[method];
    CanvasRenderingContext2D.prototype[method] = function (text, x, y, maxWidth) {
      const { c, d } = this.getTransform();
      const canvas = this.canvas;
      if (canvas.height > 0 && canvas.clientHeight > 0) {
        measure(this, String(text), Math.hypot(c, d) * (canvas.clientHeight / canvas.height));
      }
      if (maxWidth === undefined) original.call(this, text, x, y);
      else original.call(this, text, x, y, maxWidth);
    };
  };
  if (typeof CanvasRenderingContext2D !== 'undefined') {
    wrapText('fillText');
    wrapText('strokeText');
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const [image] = args;
      if (image instanceof ImageElement || (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)) {
        trackImage(image);
      }
      Reflect.apply(drawImage, this, args);
    };
  }
  if (typeof createImageBitmap === 'function') {
    const decodeImage = createImageBitmap;
    window.createImageBitmap = function (this: Window, ...args: unknown[]) {
      return (Reflect.apply(decodeImage, this, args) as Promise<ImageBitmap>).then((image) => {
        trackImage(image);
        return image;
      });
    };
  }
  if (typeof BaseAudioContext !== 'undefined') {
    const create = BaseAudioContext.prototype.createBuffer;
    BaseAudioContext.prototype.createBuffer = function (channels, frames, rate) {
      return track(create.call(this, channels, frames, rate));
    };
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (input, resolve, reject) {
      return decode.call(this, input, resolve ? (buffer) => resolve(track(buffer)) : null, reject).then(track);
    };
  }

  window.__ogmProfileSample = () => {
    // The Mini shim shadows DOM properties on this document. Its media and canvas probes still apply.
    const hasDom = !Object.hasOwn(document, 'body');
    if (hasDom && textContext && document.body) {
      const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (nodes.nextNode()) {
        const element = nodes.currentNode.parentElement;
        const text = nodes.currentNode.textContent?.trim();
        if (!element || !text || element.closest('script, style, template, [aria-hidden="true"]')) continue;
        if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ checkVisibilityCSS: true }))
          continue;
        range.selectNodeContents(nodes.currentNode);
        const box = range.getBoundingClientRect();
        if (
          box.width <= 0 ||
          box.height <= 0 ||
          box.bottom <= 0 ||
          box.top >= innerHeight ||
          box.right <= 0 ||
          box.left >= innerWidth
        )
          continue;
        const style = getComputedStyle(element);
        textContext.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        let scale = 1;
        for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
          const transform = getComputedStyle(ancestor).transform;
          if (transform !== 'none') {
            const { c, d } = new DOMMatrixReadOnly(transform);
            scale *= Math.hypot(c, d);
          }
        }
        measure(textContext, text, scale);
      }
    }
    let decodedAudioBytes = 0;
    for (let index = buffers.length - 1; index >= 0; index--) {
      const buffer = buffers[index]?.deref();
      if (!buffer) buffers.splice(index, 1);
      else decodedAudioBytes += buffer.length * buffer.numberOfChannels * 4;
    }
    if (hasDom) for (const image of document.images) trackImage(image);
    const decoded = new Map<string, number>();
    let bitmapBytes = 0;
    for (let index = images.length - 1; index >= 0; index--) {
      const image = images[index]?.deref();
      if (!image) images.splice(index, 1);
      else if (image instanceof ImageElement) {
        if (image.complete && image.currentSrc && image.naturalWidth > 0) {
          decoded.set(image.currentSrc, image.naturalWidth * image.naturalHeight * 4);
        }
      } else {
        bitmapBytes += image.width * image.height * 4;
      }
    }
    return {
      glyphPx: canvasGlyphPx,
      decodedImagesBytes: [...decoded.values()].reduce((sum, bytes) => sum + bytes, bitmapBytes),
      decodedAudioBytes,
    };
  };
}

export async function measureProfile(cdp: CDPSession, page: Page, game: Page | Frame) {
  const frames = page.frames();
  const gameFrame = game === page ? page.mainFrame() : game;
  const [heap, realms] = await Promise.all([
    cdp
      .send('Performance.getMetrics')
      .then(({ metrics }) => metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value ?? null),
    Promise.all(
      frames.map((frame) =>
        frame
          // Playwright probes guarded DOM constructors when serializing objects from the game realm.
          .evaluate(() => JSON.stringify(window.__ogmProfileSample?.() ?? null))
          .then((sample) => JSON.parse(sample) as RealmSample | null)
          .catch(() => null),
      ),
    ),
  ]);
  const glyphs = realms[frames.findIndex((frame) => frame === gameFrame)]?.glyphPx ?? null;
  const { decodedImagesBytes, decodedAudioBytes } = realms.reduce(
    (sum, sample) => ({
      decodedImagesBytes: sum.decodedImagesBytes + (sample?.decodedImagesBytes ?? 0),
      decodedAudioBytes: sum.decodedAudioBytes + (sample?.decodedAudioBytes ?? 0),
    }),
    { decodedImagesBytes: 0, decodedAudioBytes: 0 },
  );
  return {
    heapBytes: heap,
    decodedImagesBytes,
    decodedAudioBytes,
    workingSetBytes: heap === null ? null : heap + decodedImagesBytes + decodedAudioBytes,
    glyphPx: glyphs,
  };
}
