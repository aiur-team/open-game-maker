'use strict';

let tickCount = 0;
function tick() {
  tickCount++;
}

(async () => {
  const { canvas } = ogm;
  const ctx = canvas.getContext('2d');
  const handledAfterLoad = Promise.reject(new Error('Handled before the image-load checkpoint ends'));
  const atlas = await ogm.loadImage('assets/atlas-256.png');
  await handledAfterLoad.catch(() => {});

  async function rejects(call, expectedError, message) {
    let caught;
    try {
      await call();
    } catch (error) {
      caught = error;
    }
    if (!(caught instanceof expectedError) || caught.message !== message) {
      throw new Error(`Expected ${expectedError.name}: ${message}, got ${caught}`);
    }
  }
  const unavailable = (call, api) => rejects(call, TypeError, `mini subset: ${api} is not available`);
  await unavailable(() => {
    ctx.filter = 'blur(2px)';
  }, 'CanvasRenderingContext2D.filter');
  await unavailable(() => ctx.arc(0, 0, 1, 0, 1), 'CanvasRenderingContext2D.arc');
  const unsupportedName = 'method'.repeat(70);
  await unavailable(() => ctx[unsupportedName](), `CanvasRenderingContext2D.${unsupportedName}`);
  await unavailable(() => ctx['filter\0extra'], 'CanvasRenderingContext2D.filter\0extra');
  await unavailable(() => ctx.measureText('a'), 'CanvasRenderingContext2D.measureText');
  await unavailable(() => {
    ctx.imageSmoothingEnabled = true;
  }, 'CanvasRenderingContext2D.imageSmoothingEnabled');
  await unavailable(() => {
    ctx.globalCompositeOperation = 'copy';
  }, 'CanvasRenderingContext2D.globalCompositeOperation');
  await unavailable(() => canvas.getContext('webgl2'), "canvas.getContext('webgl2')");
  await unavailable(() => canvas.getContext('2d\0extra'), "canvas.getContext('2d\0extra')");
  await unavailable(() => document.createElement('div'), 'document.createElement');
  await unavailable(() => new DOMParser(), 'DOMParser');
  await unavailable(() => HTMLDivElement, 'HTMLDivElement');
  await unavailable(() => CSSStyleSheet, 'CSSStyleSheet');
  await unavailable(() => CanvasGradient, 'CanvasGradient');
  await unavailable(() => CanvasPattern, 'CanvasPattern');
  await unavailable(() => WebGLProgram, 'WebGLProgram');
  await unavailable(() => new Image(), 'Image');
  await unavailable(() => globalThis.ImageBitmap, 'ImageBitmap');
  await unavailable(() => createImageBitmap(atlas), 'createImageBitmap');
  await unavailable(() => new ImageData(1, 1), 'ImageData');
  await unavailable(() => new Path2D(), 'Path2D');
  await unavailable(() => new OffscreenCanvas(1, 1), 'OffscreenCanvas');
  await unavailable(() => WebAssembly, 'WebAssembly');
  await unavailable(() => performance.mark('test'), 'performance.mark');
  await unavailable(() => navigator.sendBeacon(), 'navigator.sendBeacon');
  await unavailable(() => navigator.serviceWorker, 'navigator.serviceWorker');
  if (typeof performance.now() !== 'number' || typeof performance.timeOrigin !== 'number') {
    throw new Error('Expected the Mini clock and time origin');
  }
  for (const schedule of [setTimeout, setInterval]) {
    await rejects(
      () => {
        schedule(null, 10_000);
      },
      TypeError,
      'timer callback must be a function',
    );
  }
  await rejects(
    () => {
      requestAnimationFrame(null);
    },
    TypeError,
    'frame callback must be a function',
  );
  const unexpectedCallback = () => {
    throw new Error('Cancelled callback ran');
  };
  if (
    clearTimeout(setTimeout(unexpectedCallback, 0)) !== undefined ||
    clearInterval(setInterval(unexpectedCallback, 0)) !== undefined ||
    cancelAnimationFrame(requestAnimationFrame(unexpectedCallback)) !== undefined
  ) {
    throw new Error('Expected cancellation to return undefined');
  }
  await unavailable(() => {
    ctx.fillStyle = 'red';
  }, 'CanvasRenderingContext2D.fillStyle');
  await rejects(
    () => ctx.translate(0.5, 0),
    TypeError,
    'mini subset: translate requires integer coordinates or scales',
  );
  await rejects(
    () => ctx.drawImage(atlas, 0, 0, 255, 256),
    TypeError,
    'mini subset: drawImage destination size requires nonzero integer multiples of the source size',
  );
  await rejects(() => ctx.fillText('a', 0, 0), TypeError, 'mini subset: fillText() needs a registered bitmap font');
  for (let depth = 0; depth < 32; depth++) ctx.save();
  await rejects(() => ctx.save(), RangeError, 'mini subset: save() depth 32 exceeded');
  for (let depth = 0; depth < 32; depth++) ctx.restore();
  await rejects(
    () => ogm.loadImage('../atlas.png'),
    TypeError,
    'mini subset: loadImage requires a bundle-relative PNG path',
  );
  await rejects(
    () => ogm.loadImage('assets/too-wide.png'),
    RangeError,
    'mini subset: loadImage assets/too-wide.png is 513x1 and exceeds 512 px',
  );
  await rejects(
    () => ogm.loadImage('assets/errors/not_png.png'),
    TypeError,
    'mini subset: loadImage assets/errors/not_png.png must contain a PNG image',
  );
  await rejects(
    () => ogm.loadImage('assets/missing.png'),
    Error,
    'mini subset: loadImage assets/missing.png failed with HTTP 404',
  );
  const missingImage = `assets/${'x'.repeat(229)}.png`;
  await rejects(
    () => globalThis.ogm.loadImage(missingImage),
    Error,
    `mini subset: loadImage ${missingImage} failed with HTTP 404`,
  );

  requestAnimationFrame(() => {
    const task = Promise.reject(new Error('Handled frame callback rejection'));
    void task.catch(() => {});
    return task;
  });
  await new Promise((resolve) => requestAnimationFrame(resolve));
  if (tickCount !== 1) throw new Error(`Expected the entry's tick hook to run once, got ${tickCount}`);

  ogm.registerBitmapFont(
    {
      family: 'conformance',
      size: 1,
      lineHeight: 1,
      ascent: 1,
      atlas: 'assets/atlas-256.png',
      glyphs: { A: [0, 0, 1, 1, 0, 0, 1] },
    },
    atlas,
  );
  ctx.fillText('A', -10, -10);
  atlas.close();
  await rejects(() => ctx.drawImage(atlas, 0, 0), TypeError, 'mini subset: drawImage requires an open bitmap');
  await rejects(() => ctx.fillText('A', -10, -10), TypeError, 'mini subset: fillText() needs an open bitmap atlas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(157, 117, 6, 6);
})();
