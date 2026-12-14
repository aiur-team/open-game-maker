import { test, expect } from '@playwright/test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `import { captureSaveThumbnail, snapshotReportFrame, createSaveThumbnailCache } from './src/saves/thumbnail.ts';
      import { createReportViewHold, encodeReportFrame } from './src/saves/report-frame-encoding.ts';
      import { createReportFrameRing } from './src/saves/report-frame-ring.ts';
      import { onThreeRender } from './src/three/render-events.ts';
      import { Scene, OrthographicCamera, Color } from 'three';
      import { createRenderer } from './src/three/renderer.ts';
      Object.assign(window, { captureSaveThumbnail, snapshotReportFrame, encodeReportFrame, createReportViewHold, createReportFrameRing, createSaveThumbnailCache, onThreeRender, createRenderer, Scene, OrthographicCamera, Color });`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
});

test('encodes a retained frame at its original size after capture', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 780;
    canvas.height = 1688;
    canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height);
    const bitmap = await createImageBitmap(canvas);
    const result = await (
      window as unknown as {
        encodeReportFrame(
          b: ImageBitmap,
          hold: () => () => void,
        ): Promise<{ image: string; fallback: boolean } | undefined>;
      }
    ).encodeReportFrame(bitmap, () => () => {});
    const image = result?.image;
    const decoded = new Image();
    decoded.src = image ?? '';
    await decoded.decode();
    bitmap.close();
    return { width: decoded.width, height: decoded.height, type: image?.slice(0, 16) };
  });
  expect(result).toEqual({ width: 780, height: 1688, type: 'data:image/webp;' });
});

test('keeps an opaque non-preserved WebGL layer above another canvas', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const lower = document.createElement('canvas');
    lower.width = 320;
    lower.height = 180;
    Object.assign(lower.style, { position: 'absolute', inset: '0', zIndex: '0' });
    const ctx = lower.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 320, 180);
    document.body.append(lower);
    const upper = document.createElement('canvas');
    upper.width = 320;
    upper.height = 180;
    Object.assign(upper.style, { position: 'absolute', inset: '0', zIndex: '1' });
    document.body.append(upper);
    const gl = upper.getContext('webgl', { alpha: true, preserveDrawingBuffer: false })!;
    gl.clearColor(0, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const bitmap = await (
      window as unknown as { snapshotReportFrame(): Promise<ImageBitmap | undefined> }
    ).snapshotReportFrame();
    if (!bitmap) return undefined;
    const result = document.createElement('canvas');
    result.width = bitmap.width;
    result.height = bitmap.height;
    const out = result.getContext('2d')!;
    out.drawImage(bitmap, 0, 0);
    bitmap.close();
    return Array.from(out.getImageData(100, 50, 1, 1).data);
  });
  expect(pixel).toBeDefined();
  expect(pixel![0]).toBeLessThan(40);
  expect(pixel![1]).toBeGreaterThan(200);
});

test('encodes a retained frame when worker support is unavailable', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 780;
    canvas.height = 1688;
    canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height);
    const bitmap = await createImageBitmap(canvas);
    const originalWorker = window.Worker;
    try {
      Object.defineProperty(window, 'Worker', { value: undefined, configurable: true });
      let overlaySeen = false;
      const observer = new MutationObserver((records) => {
        if (records.some((record) => record.addedNodes.length > 0)) overlaySeen = true;
      });
      observer.observe(document.body, { childList: true });
      const sdk = window as unknown as {
        createReportViewHold(b: ImageBitmap): () => () => void;
        encodeReportFrame(
          b: ImageBitmap,
          hold: () => () => void,
        ): Promise<{ image: string; fallback: boolean } | undefined>;
      };
      const result = await sdk.encodeReportFrame(bitmap, sdk.createReportViewHold(bitmap));
      observer.disconnect();
      const image = result?.image;
      const decoded = new Image();
      decoded.src = image ?? '';
      await decoded.decode();
      return { width: decoded.width, height: decoded.height, fallback: result?.fallback, overlaySeen };
    } finally {
      Object.defineProperty(window, 'Worker', { value: originalWorker, configurable: true });
      bitmap.close();
    }
  });
  expect(result).toEqual({ width: 780, height: 1688, fallback: true, overlaySeen: true });
});

test('shares one correctly placed view hold across fallback encodes', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 20;
    const bitmap = await createImageBitmap(canvas);
    const sdk = window as unknown as { createReportViewHold(b: ImageBitmap): () => () => void };
    const hold = sdk.createReportViewHold(bitmap);
    const releaseOne = hold();
    const releaseTwo = hold();
    const overlays = () => document.querySelectorAll('[aria-label="Capturing screenshots"]');
    const item = overlays()[0] as HTMLCanvasElement;
    const before = {
      count: overlays().length,
      left: item.style.left,
      top: item.style.top,
      width: item.style.width,
      height: item.style.height,
      pointer: item.style.pointerEvents,
    };
    releaseOne();
    const middle = overlays().length;
    releaseTwo();
    const after = overlays().length;
    bitmap.close();
    return { before, middle, after };
  });
  expect(result).toEqual({
    before: { count: 1, left: '0px', top: '0px', width: '100vw', height: '100vh', pointer: 'auto' },
    middle: 1,
    after: 0,
  });
});

test.describe('phone report frames', () => {
  test.use({ deviceScaleFactor: 3 });
  test('retains and encodes a detailed frame', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/health');
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const result = await page.evaluate(async () => {
      document.body.innerHTML = '';
      document.body.style.margin = '0';
      const canvas = document.createElement('canvas');
      canvas.width = 780;
      canvas.height = 1688;
      canvas.style.width = '390px';
      canvas.style.height = '844px';
      document.body.append(canvas);
      const context = canvas.getContext('2d')!;
      const data = context.createImageData(canvas.width, canvas.height);
      let seed = 123456789;
      for (let i = 0; i < data.data.length; i += 4) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        data.data[i] = seed & 255;
        data.data[i + 1] = (seed >>> 8) & 255;
        data.data[i + 2] = (seed >>> 16) & 255;
        data.data[i + 3] = 255;
      }
      context.putImageData(data, 0, 0);
      const sdk = window as unknown as {
        snapshotReportFrame(): Promise<ImageBitmap | undefined>;
        encodeReportFrame(
          bitmap: ImageBitmap,
          hold: () => () => void,
        ): Promise<{ image: string; fallback: boolean } | undefined>;
      };
      const bitmap = await sdk.snapshotReportFrame();
      if (!bitmap) return undefined;
      const encoded = await sdk.encodeReportFrame(bitmap, () => () => {});
      bitmap.close();
      return encoded?.image.length;
    });
    expect(result).toBeGreaterThan(196_608);
    expect(result).toBeLessThanOrEqual(3_145_728);
  });
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ] as const) {
    test(`snapshots masked ${width}x${height} game at capped DPR`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/health');
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
      const result = await page.evaluate(
        async ({ width, height }) => {
          document.body.innerHTML = '';
          document.body.style.margin = '0';
          const canvas = document.createElement('canvas');
          canvas.width = width * 2;
          canvas.height = height * 2;
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
          const context = canvas.getContext('2d')!;
          context.fillStyle = 'red';
          context.fillRect(0, 0, canvas.width, canvas.height);
          document.body.append(canvas);
          const cover = document.createElement('div');
          Object.assign(cover.style, {
            position: 'absolute',
            left: '0',
            top: '0',
            width: '40px',
            height: '40px',
            background: 'white',
          });
          document.body.append(cover);
          const bitmap = await (
            window as unknown as { snapshotReportFrame(): Promise<ImageBitmap | undefined> }
          ).snapshotReportFrame();
          if (!bitmap) return undefined;
          const output = document.createElement('canvas');
          output.width = bitmap.width;
          output.height = bitmap.height;
          const out = output.getContext('2d')!;
          out.drawImage(bitmap, 0, 0);
          bitmap.close();
          return {
            width: output.width,
            height: output.height,
            hidden: Array.from(out.getImageData(10, 10, 1, 1).data),
            visible: Array.from(out.getImageData(200, 200, 1, 1).data),
          };
        },
        { width, height },
      );
      expect(result).toBeDefined();
      expect(result!.width).toBe(width * 2);
      expect(result!.height).toBe(height * 2);
      expect(result!.hidden[0]).toBeLessThan(40);
      expect(result!.visible[0]).toBeGreaterThan(200);
    });
  }
});

test('captures visible WebGL and 2D layers beneath a transparent overlay', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const sdk = window as unknown as {
      captureSaveThumbnail: () => string | undefined;
      createSaveThumbnailCache: typeof import('./thumbnail.js').createSaveThumbnailCache;
      onThreeRender: typeof import('../three/render-events.js').onThreeRender;
      Scene: typeof import('three').Scene;
      Color: typeof import('three').Color;
      OrthographicCamera: typeof import('three').OrthographicCamera;
      createRenderer: (
        canvas: HTMLCanvasElement,
        options: { tier: 'low'; preserveDrawingBuffer: boolean },
      ) => {
        renderer: import('three').WebGLRenderer;
        dispose(): void;
      };
    };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const glCanvas = document.createElement('canvas');
    Object.assign(glCanvas.style, { position: 'absolute', inset: '0', width: '320px', height: '180px' });
    document.body.append(glCanvas);
    const renderer = sdk.createRenderer(glCanvas, { tier: 'low', preserveDrawingBuffer: false });
    const gl = renderer.renderer.getContext();
    const cache = sdk.createSaveThumbnailCache({ onFrame: sdk.onThreeRender });
    const ink = document.createElement('canvas');
    ink.width = 320;
    ink.height = 180;
    Object.assign(ink.style, { position: 'absolute', inset: '0' });
    document.body.append(ink);
    ink.getContext('2d')!.fillRect(0, 0, 30, 30);
    const overlay = document.createElement('canvas');
    overlay.width = 640;
    overlay.height = 360;
    Object.assign(overlay.style, { position: 'absolute', inset: '0', width: '320px', height: '180px' });
    document.body.append(overlay);
    const scene = new sdk.Scene();
    scene.background = new sdk.Color(0xff0000);
    const camera = new sdk.OrthographicCamera();
    renderer.renderer.render(scene, camera);
    await Promise.resolve();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    cache.pause();
    const data = cache.atOffset(0)?.image;
    const image = new Image();
    image.src = data ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const context = decoded.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const red = Array.from(context.getImageData(100, 50, 1, 1).data);
    const black = Array.from(context.getImageData(5, 5, 1, 1).data);
    const preserved = gl.getContextAttributes()?.preserveDrawingBuffer;
    cache.dispose();
    renderer.dispose();
    return { preserved, dataLength: data?.length, red, black };
  });
  expect(result.preserved).toBe(false);
  expect(result.dataLength).toBeLessThanOrEqual(32768);
  expect(result.red[0]).toBeGreaterThan(200);
  expect(result.red[1]).toBeLessThan(40);
  expect(result.black[0]).toBeLessThan(40);
  const discarded = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    document.body.append(canvas);
    const gl = canvas.getContext('webgl', { alpha: false, preserveDrawingBuffer: false })!;
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return sdk.captureSaveThumbnail();
  });
  expect(discarded).toBeUndefined();
});

test('does not include pixels clipped by a parent or hidden by an ancestor', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const parent = document.createElement('div');
    Object.assign(parent.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100px',
      height: '100px',
      overflow: 'hidden',
    });
    document.body.append(parent);
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    parent.append(canvas);
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'red';
    context.fillRect(0, 0, 100, 100);
    context.fillStyle = 'blue';
    context.fillRect(100, 0, 100, 100);
    const hidden = document.createElement('div');
    hidden.style.opacity = '0';
    const hiddenCanvas = document.createElement('canvas');
    hiddenCanvas.width = 500;
    hiddenCanvas.height = 500;
    hidden.append(hiddenCanvas);
    document.body.append(hidden);
    const data = sdk.captureSaveThumbnail();
    const image = new Image();
    image.src = data ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const resultContext = decoded.getContext('2d')!;
    resultContext.drawImage(image, 0, 0);
    return {
      width: image.width,
      height: image.height,
      pixel: Array.from(resultContext.getImageData(80, 45, 1, 1).data),
    };
  });
  expect(result.width).toBe(90);
  expect(result.height).toBe(90);
  expect(result.pixel[0]).toBeGreaterThan(200);
  expect(result.pixel[2]).toBeLessThan(40);
});

test('preserves parent stacking order and masks covered canvas pixels', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixels = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    for (const [z, color] of [
      [2, 'red'],
      [1, 'blue'],
    ] as const) {
      const parent = document.createElement('div');
      Object.assign(parent.style, { position: 'absolute', inset: '0', zIndex: String(z) });
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      canvas.getContext('2d')!.fillStyle = color;
      canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
      parent.append(canvas);
      document.body.append(parent);
    }
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '50px',
      height: '50px',
      zIndex: '3',
      background: 'white',
    });
    document.body.append(cover);
    const data = sdk.captureSaveThumbnail();
    const image = new Image();
    image.src = data ?? '';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return {
      visible: Array.from(context.getImageData(100, 50, 1, 1).data),
      covered: Array.from(context.getImageData(5, 5, 1, 1).data),
    };
  });
  expect(pixels.visible[0]).toBeGreaterThan(200);
  expect(pixels.visible[2]).toBeLessThan(40);
  expect(pixels.covered[0]).toBeLessThan(40);
});

test('declines a layer hidden by a non-rectangular clip', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.style.clipPath = 'circle(20%)';
    canvas.getContext('2d')!.fillStyle = 'red';
    canvas.getContext('2d')!.fillRect(0, 0, 160, 180);
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(160, 0, 160, 180);
    document.body.append(canvas);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines capture when an ancestor pseudo-element obscures the canvas', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML =
      '<style>.covered::after { content: ""; position: absolute; inset: 0; background: black }</style>';
    const parent = document.createElement('div');
    parent.className = 'covered';
    parent.style.position = 'relative';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'red';
    canvas.getContext('2d')!.fillRect(0, 0, 160, 180);
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(160, 0, 160, 180);
    parent.append(canvas);
    document.body.append(parent);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('excludes canvas pixels hidden by a clipping container border', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const parent = document.createElement('div');
    Object.assign(parent.style, { width: '100px', height: '100px', border: '20px solid black', overflow: 'hidden' });
    const canvas = document.createElement('canvas');
    canvas.width = 140;
    canvas.height = 140;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 140, 140);
    canvas.getContext('2d')!.fillStyle = 'red';
    canvas.getContext('2d')!.fillRect(100, 0, 40, 140);
    parent.append(canvas);
    document.body.append(parent);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const ctx = decoded.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return { width: image.width, height: image.height, pixel: Array.from(ctx.getImageData(85, 45, 1, 1).data) };
  });
  expect(result.width).toBe(90);
  expect(result.height).toBe(90);
  expect(result.pixel[0]).toBeLessThan(40);
  expect(result.pixel[2]).toBeGreaterThan(200);
});

test('masks a blurred shadow only as far as it paints', async ({ page }) => {
  // The Blobs HUD shadow (0 10px 30px) once masked 250px and blacked out a phone landscape frame.
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await page.setViewportSize({ width: 320, height: 180 });
  await page.evaluate(() => {
    document.documentElement.style.background = 'white';
    document.body.style.margin = '0';
    document.body.innerHTML =
      '<div style="position:absolute;left:0;top:0;width:40px;height:40px;background:white;box-shadow:0 10px 30px black"></div>';
  });
  const screenshot = (await page.screenshot()).toString('base64');
  const data = await page.evaluate(async (png) => {
    const shot = new Image();
    shot.src = `data:image/png;base64,${png}`;
    await shot.decode();
    const scan = document.createElement('canvas');
    scan.width = shot.width;
    scan.height = shot.height;
    const scanContext = scan.getContext('2d')!;
    scanContext.drawImage(shot, 0, 0);
    const pixels = scanContext.getImageData(0, 0, scan.width, scan.height).data;
    let paintedBottom = 0;
    for (let y = 0; y < scan.height; y += 1) if (pixels[(y * scan.width + 20) * 4]! < 255) paintedBottom = y + 1;
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.prepend(canvas);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const ctx = decoded.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    let coveredBottom = 0;
    for (let y = 0; y < decoded.height; y += 1) if (ctx.getImageData(10, y, 1, 1).data[2]! < 40) coveredBottom = y + 1;
    return {
      paintedBottom,
      coveredBottom: coveredBottom * (320 / decoded.width),
      clear: Array.from(ctx.getImageData(100, 75, 1, 1).data),
    };
  }, screenshot);
  expect(data.paintedBottom).toBeGreaterThan(60);
  // Every pixel the browser paints for the shadow stays masked.
  expect(data.coveredBottom).toBeGreaterThanOrEqual(data.paintedBottom);
  // A blur paints up to 1.5x its radius (3 sigma): 40px box + 10px offset + 45px.
  expect(data.coveredBottom).toBeGreaterThanOrEqual(95);
  // Canvas well beyond the blur stays visible.
  expect(data.coveredBottom).toBeLessThanOrEqual(120);
  expect(data.clear[2]).toBeGreaterThan(200);
});

test('keeps game pixels visible through a translucent HUD shadow', async ({ page }) => {
  // Blobs' landscape HUD panels sit beside the board; padding their 25% shadow hid most of the board in bug reports.
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await page.setViewportSize({ width: 320, height: 180 });
  const data = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.style.margin = '0';
    document.body.innerHTML =
      '<div style="position:absolute;left:0;top:0;width:100px;height:60px;background:white;' +
      'box-shadow:rgba(255,255,255,0.35) 0 1px 0 inset, rgba(0,0,0,0.25) 0 10px 30px"></div>';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.prepend(canvas);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const ctx = decoded.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const at = (x: number, y: number) =>
      Array.from(ctx.getImageData((x * decoded.width) / 320, (y * decoded.height) / 180, 1, 1).data);
    return { panel: at(50, 30), right: at(115, 30), below: at(50, 75) };
  });
  // The panel itself is HTML the capture cannot draw, so it stays masked.
  expect(data.panel[2]).toBeLessThan(40);
  // The player sees the game through the shadow, so the report must too.
  expect(data.right[2]).toBeGreaterThan(200);
  expect(data.below[2]).toBeGreaterThan(200);
});

test('masks shadows whose lengths compute in exponent notation', async ({ page }) => {
  // Chromium serializes 1000000px as 1e+06px; reading it as 6px left the painted shadow unmasked.
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '10px',
      height: '10px',
      boxShadow: '0 0 1000000px black',
    });
    document.body.append(overlay);
    return { computed: getComputedStyle(overlay).boxShadow, image: sdk.captureSaveThumbnail() };
  });
  // The shadow darkens the whole canvas, so nothing readable may be captured.
  expect(result.image).toBeUndefined();
});

test('masks an offset shadow while retaining uncovered canvas', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '40px',
      height: '40px',
      boxShadow: '100px 0 0 black',
    });
    document.body.append(overlay);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const ctx = decoded.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return {
      covered: Array.from(ctx.getImageData(55, 5, 1, 1).data),
      visible: Array.from(ctx.getImageData(140, 50, 1, 1).data),
    };
  });
  expect(data.covered[2]).toBeLessThan(40);
  expect(data.visible[2]).toBeGreaterThan(200);
});

test('masks a visible cover inside a visibility-hidden ancestor', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const parent = document.createElement('div');
    Object.assign(parent.style, { position: 'absolute', inset: '0', visibility: 'hidden' });
    const cover = document.createElement('div');
    Object.assign(cover.style, { width: '50px', height: '50px', visibility: 'visible', background: 'white' });
    parent.append(cover);
    document.body.append(parent);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const decoded = document.createElement('canvas');
    decoded.width = image.width;
    decoded.height = image.height;
    const ctx = decoded.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return Array.from(ctx.getImageData(5, 5, 1, 1).data);
  });
  expect(pixel[2]).toBeLessThan(40);
});

test('declines capture when object-fit crops canvas pixels', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    Object.assign(canvas.style, { width: '100px', height: '100px', objectFit: 'cover' });
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 200, 100);
    canvas.getContext('2d')!.fillStyle = 'red';
    canvas.getContext('2d')!.fillRect(0, 0, 50, 100);
    document.body.append(canvas);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('captures gameplay around bounded control pseudo-elements', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = `<style>
      .tray { position:absolute; right:5px; bottom:5px; width:30px; height:30px; background:brown; box-shadow:0 3px 3px black }
      .face { position:absolute; left:50%; top:50%; width:6px; height:4px; transform:translate(-50%,-50%) }
      .face::before { content:''; position:absolute; left:0; top:0; width:1.5px; height:1.5px; background:black; box-shadow:4.5px 0 black }
    </style>`;
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const tray = document.createElement('div');
    tray.className = 'tray';
    const face = document.createElement('span');
    face.className = 'face';
    tray.append(face);
    document.body.append(tray);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const context = output.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(5, 5, 1, 1).data);
  });
  expect(result[2]).toBeGreaterThan(200);
});

test('keeps opaque black canvas overlays above other layers', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    for (const color of ['red', 'black']) {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 180;
      Object.assign(canvas.style, { position: 'absolute', inset: '0' });
      canvas.getContext('2d')!.fillStyle = color;
      canvas.getContext('2d')!.fillRect(0, 0, 320, 180);
      document.body.append(canvas);
    }
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const context = output.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(20, 20, 1, 1).data);
  });
  expect(pixel[0]).toBeLessThan(40);
});

test('declines a canvas beneath an individually scaled clipping ancestor', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const parent = document.createElement('div');
    Object.assign(parent.style, {
      width: '100px',
      height: '100px',
      overflow: 'hidden',
      scale: '0.5',
      transformOrigin: 'top left',
    });
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    parent.append(canvas);
    document.body.append(parent);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('does not capture canvas pixels hidden by content-visibility', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const parent = document.createElement('div');
    parent.style.contentVisibility = 'hidden';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 160, 180);
    ctx.fillStyle = 'blue';
    ctx.fillRect(160, 0, 160, 180);
    parent.append(canvas);
    document.body.append(parent);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines the whole capture when a foreground canvas has unsupported clipping', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const background = document.createElement('canvas');
    background.width = 320;
    background.height = 180;
    const ctx = background.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 160, 180);
    ctx.fillStyle = 'blue';
    ctx.fillRect(160, 0, 160, 180);
    document.body.append(background);
    const foreground = document.createElement('canvas');
    foreground.width = 100;
    foreground.height = 100;
    Object.assign(foreground.style, { position: 'absolute', left: '0', top: '0', clipPath: 'circle(50%)' });
    foreground.getContext('2d')!.fillRect(0, 0, 100, 100);
    document.body.append(foreground);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines unsupported canvas stacking contexts and group opacity', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const captures = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    function canvas(): HTMLCanvasElement {
      const layer = document.createElement('canvas');
      layer.width = 200;
      layer.height = 100;
      const ctx = layer.getContext('2d')!;
      ctx.fillStyle = 'red';
      ctx.fillRect(0, 0, 100, 100);
      ctx.fillStyle = 'blue';
      ctx.fillRect(100, 0, 100, 100);
      return layer;
    }
    document.body.innerHTML = '';
    const parent = document.createElement('div');
    parent.style.willChange = 'transform';
    parent.append(canvas());
    document.body.append(parent);
    const stacking = sdk.captureSaveThumbnail();
    document.body.innerHTML = '';
    const group = document.createElement('div');
    group.style.opacity = '0.5';
    group.append(canvas(), canvas());
    document.body.append(group);
    return [stacking, sdk.captureSaveThumbnail()];
  });
  expect(captures).toEqual([undefined, undefined]);
});

test('masks a transformed element shadow', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '10px',
      height: '10px',
      transform: 'scale(5)',
      transformOrigin: 'top left',
      boxShadow: '20px 0 black',
    });
    document.body.append(cover);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(60, 10, 1, 1).data);
  });
  expect(result[2]).toBeLessThan(40);
});

test('declines pseudo-elements with independent transforms', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML =
      '<style>.cover::after { content:""; position:absolute; width:30px; height:30px; translate:115px 0; background:black }</style>';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    const cover = document.createElement('div');
    cover.className = 'cover';
    cover.style.position = 'absolute';
    document.body.append(cover);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

for (const context of ['fixed', 'flex'] as const) {
  test(`honors ${context} stacking contexts`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 180 });
    await page.goto('/health');
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const pixel = await page.evaluate(async (kind) => {
      const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
      document.body.innerHTML = '';
      document.body.style.margin = '0';
      if (kind === 'flex') document.body.style.display = 'flex';
      const front = document.createElement('div');
      Object.assign(front.style, { position: 'absolute', left: '0', top: '0', zIndex: '2' });
      const red = document.createElement('canvas');
      red.width = 200;
      red.height = 100;
      red.getContext('2d')!.fillStyle = 'red';
      red.getContext('2d')!.fillRect(0, 0, 200, 100);
      front.append(red);
      document.body.append(front);
      const back = document.createElement('div');
      if (kind === 'fixed') Object.assign(back.style, { position: 'fixed', left: '0', top: '0' });
      else Object.assign(back.style, { zIndex: '1' });
      const blue = document.createElement('canvas');
      blue.width = 400;
      blue.height = 200;
      Object.assign(blue.style, { width: '200px', height: '100px', position: 'relative', zIndex: '100' });
      const ctx = blue.getContext('2d')!;
      ctx.fillStyle = 'blue';
      ctx.fillRect(0, 0, 400, 200);
      ctx.fillStyle = 'green';
      ctx.fillRect(350, 150, 50, 50);
      back.append(blue);
      document.body.append(back);
      const image = new Image();
      image.src = sdk.captureSaveThumbnail() ?? '';
      await image.decode();
      const output = document.createElement('canvas');
      output.width = image.width;
      output.height = image.height;
      const out = output.getContext('2d')!;
      out.drawImage(image, 0, 0);
      return Array.from(out.getImageData(20, 20, 1, 1).data);
    }, context);
    expect(pixel[0]).toBeGreaterThan(200);
    expect(pixel[2]).toBeLessThan(40);
  });
}

test('paints positioned canvases above later normal-flow canvases', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const red = document.createElement('canvas');
    red.width = 200;
    red.height = 100;
    Object.assign(red.style, { position: 'absolute', left: '0', top: '0' });
    red.getContext('2d')!.fillStyle = 'red';
    red.getContext('2d')!.fillRect(0, 0, 200, 100);
    document.body.append(red);
    const blue = document.createElement('canvas');
    blue.width = 400;
    blue.height = 200;
    Object.assign(blue.style, { width: '200px', height: '100px' });
    const ctx = blue.getContext('2d')!;
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 400, 200);
    ctx.fillStyle = 'green';
    ctx.fillRect(350, 150, 50, 50);
    document.body.append(blue);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(20, 20, 1, 1).data);
  });
  expect(pixel[0]).toBeGreaterThan(200);
  expect(pixel[2]).toBeLessThan(40);
});

test('declines floated canvases with ambiguous paint order', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    canvas.style.cssFloat = 'left';
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines canvases inside zoomed clipping containers', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const parent = document.createElement('div');
    Object.assign(parent.style, { width: '100px', height: '100px', overflow: 'hidden', zoom: '0.5' });
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    parent.append(canvas);
    document.body.append(parent);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines canvases with outlines that can hide another layer', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const background = document.createElement('canvas');
    background.width = 200;
    background.height = 100;
    const ctx = background.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(background);
    const foreground = document.createElement('canvas');
    foreground.width = 20;
    foreground.height = 20;
    Object.assign(foreground.style, { position: 'absolute', left: '50px', top: '20px', outline: '20px solid black' });
    document.body.append(foreground);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('masks embedded content covering a canvas', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'blue';
    context.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const object = document.createElement('object');
    object.type = 'image/svg+xml';
    object.data =
      'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="50" height="50"%3E%3Crect width="50" height="50" fill="black"/%3E%3C/svg%3E';
    Object.assign(object.style, { position: 'absolute', left: '0', top: '0', width: '50px', height: '50px' });
    await new Promise<void>((resolve) => {
      object.onload = () => resolve();
      document.body.append(object);
    });
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(5, 5, 1, 1).data);
  });
  expect(pixel[2]).toBeLessThan(40);
});

test('masks inline SVG covering a canvas', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'blue';
    context.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    overlay.setAttribute('width', '50');
    overlay.setAttribute('height', '50');
    Object.assign(overlay.style, { position: 'absolute', left: '0', top: '0' });
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('width', '50');
    rect.setAttribute('height', '50');
    rect.setAttribute('fill', 'black');
    overlay.append(rect);
    document.body.append(overlay);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(5, 5, 1, 1).data);
  });
  expect(pixel[2]).toBeLessThan(40);
});

test('composites solid canvas backgrounds over lower layers', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixels = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const background = document.createElement('canvas');
    background.width = 200;
    background.height = 100;
    const ctx = background.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(background);
    const overlay = document.createElement('canvas');
    overlay.width = 100;
    overlay.height = 100;
    Object.assign(overlay.style, { position: 'absolute', left: '0', top: '0', background: 'black' });
    document.body.append(overlay);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const result = document.createElement('canvas');
    result.width = image.width;
    result.height = image.height;
    const output = result.getContext('2d')!;
    output.drawImage(image, 0, 0);
    return [Array.from(output.getImageData(5, 20, 1, 1).data), Array.from(output.getImageData(120, 20, 1, 1).data)];
  });
  expect(pixels[0]![0]).toBeLessThan(40);
  expect(pixels[1]![2]).toBeGreaterThan(150);
  const zeroBitmap = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const base = document.createElement('canvas');
    base.width = 200;
    base.height = 100;
    base.getContext('2d')!.fillRect(0, 0, 200, 100);
    base.getContext('2d')!.fillStyle = 'blue';
    base.getContext('2d')!.fillRect(0, 0, 100, 100);
    document.body.append(base);
    const cover = document.createElement('canvas');
    cover.width = 0;
    cover.height = 0;
    Object.assign(cover.style, {
      position: 'absolute',
      width: '100px',
      height: '100px',
      left: '0',
      top: '0',
      backgroundColor: 'black',
    });
    document.body.append(cover);
    return sdk.captureSaveThumbnail();
  });
  expect(zeroBitmap).toBeUndefined();

  const fractionalOpacity = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 100;
    canvas.style.backgroundColor = 'red';
    canvas.style.opacity = '0.5';
    canvas.getContext('2d')!.fillStyle = 'blue';
    canvas.getContext('2d')!.fillRect(0, 0, 100, 100);
    document.body.append(canvas);
    return sdk.captureSaveThumbnail();
  });
  expect(fractionalOpacity).toBeUndefined();
});

test('covers fractional canvas background edges conservatively', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const base = document.createElement('canvas');
    base.width = 100;
    base.height = 80;
    base.getContext('2d')!.fillStyle = 'red';
    base.getContext('2d')!.fillRect(0, 0, 100, 80);
    document.body.append(base);
    const cover = document.createElement('canvas');
    cover.width = 50;
    cover.height = 80;
    Object.assign(cover.style, {
      position: 'absolute',
      left: '0.4px',
      top: '0',
      width: '49.2px',
      height: '80px',
      background: 'black',
    });
    document.body.append(cover);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const context = output.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(49, 30, 1, 1).data);
  });
  // WebP compression can bleed a small amount of neighbouring red into the masked pixel.
  expect(pixel[0]).toBeLessThan(80);
});

test('declines SVG overlays that can paint outside their bounds', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'red';
    context.fillRect(0, 0, 100, 100);
    context.fillStyle = 'blue';
    context.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    overlay.setAttribute('width', '10');
    overlay.setAttribute('height', '10');
    Object.assign(overlay.style, { position: 'absolute', left: '50px', top: '30px', overflow: 'visible' });
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M0 5 H10');
    path.setAttribute('stroke', 'black');
    path.setAttribute('stroke-width', '40');
    overlay.append(path);
    document.body.append(overlay);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines border images that paint outside element bounds', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'red';
    context.fillRect(0, 0, 100, 100);
    context.fillStyle = 'blue';
    context.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'absolute',
      left: '100px',
      top: '20px',
      width: '10px',
      height: '10px',
      border: '10px solid transparent',
      borderImage: 'linear-gradient(black,black) 1 / 10px / 4',
    });
    document.body.append(cover);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('masks text that paints beyond its element bounds', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'blue';
    context.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'absolute',
      left: '50px',
      top: '20px',
      width: '10px',
      font: '40px sans-serif',
      whiteSpace: 'nowrap',
      color: 'black',
    });
    cover.textContent = 'MMMM';
    document.body.append(cover);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(40, 20, 1, 1).data);
  });
  expect(pixel[2]).toBeLessThan(40);
});

test('masks text strokes that extend beyond the text bounds', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const pixel = await page.evaluate(async () => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    document.body.style.margin = '0';
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 320, 180);
    document.body.append(canvas);
    const text = document.createElement('div');
    Object.assign(text.style, {
      position: 'absolute',
      left: '100px',
      top: '40px',
      font: '10px sans-serif',
      color: 'transparent',
      webkitTextStroke: '60px black',
    });
    text.textContent = 'A';
    document.body.append(text);
    const image = new Image();
    image.src = sdk.captureSaveThumbnail() ?? '';
    await image.decode();
    const output = document.createElement('canvas');
    output.width = image.width;
    output.height = image.height;
    const out = output.getContext('2d')!;
    out.drawImage(image, 0, 0);
    return Array.from(out.getImageData(40, 25, 1, 1).data);
  });
  expect(pixel[2]).toBeLessThan(40);
});

test('declines text decoration that can paint outside its bounds', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const data = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    const text = document.createElement('div');
    Object.assign(text.style, {
      position: 'absolute',
      left: '50px',
      top: '20px',
      font: '10px sans-serif',
      textDecoration: 'underline solid black 20px',
      textUnderlineOffset: '50px',
    });
    text.textContent = 'label';
    document.body.append(text);
    return sdk.captureSaveThumbnail();
  });
  expect(data).toBeUndefined();
});

test('declines capture under a modal backdrop', async ({ page }) => {
  await page.goto('/health');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  const result = await page.evaluate(() => {
    const sdk = window as unknown as { captureSaveThumbnail: () => string | undefined };
    document.body.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = 'blue';
    ctx.fillRect(100, 0, 100, 100);
    document.body.append(canvas);
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.showModal();
    return sdk.captureSaveThumbnail();
  });
  expect(result).toBeUndefined();
});
