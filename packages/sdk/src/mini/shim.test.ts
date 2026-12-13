import { PROFILES } from '@ogm/contracts/browser';
import { Blob, Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';

import { createMiniContext, installMiniRealm } from './shim.js';
import subset from './subset.json' with { type: 'json' };

function setup() {
  const methods = {
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  };
  const raw = {
    ...methods,
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'multiply',
    globalAlpha: 1,
    fillStyle: '#000000',
  };
  const image = { width: 8, height: 6 } as ImageBitmap;
  const ctx = createMiniContext(raw as unknown as CanvasRenderingContext2D, new WeakSet([image]));
  return { ctx, image, methods, raw };
}

describe('Mini Canvas2D', () => {
  it('exposes the native allowlist and guards every other member', () => {
    const { ctx } = setup();
    expect(subset.maxImageEdge).toBe(PROFILES.mini.budgets.maxTexture);
    expect(Object.keys(ctx).sort()).toEqual([...subset.context].sort());
    for (const name of ['filter', 'shadowBlur', 'createLinearGradient', 'getImageData', 'canvas', 'rotate']) {
      expect(() => Reflect.get(ctx, name)).toThrow(`CanvasRenderingContext2D.${name}`);
      expect(() => Reflect.set(ctx, name, 'anything')).toThrow(`CanvasRenderingContext2D.${name}`);
    }
  });

  it('forwards the three sprite overloads and rejects fractional or non-integer scaling', () => {
    const { ctx, image, methods } = setup();
    ctx.drawImage(image, -1, 0);
    ctx.drawImage(image, 1, 2, 16, 6);
    ctx.drawImage(image, 2, 0, 4, 2, 5, 6, -12, 4);
    expect(methods.drawImage.mock.calls).toEqual([
      [image, -1, 0],
      [image, 1, 2, 16, 6],
      [image, 2, 0, 4, 2, 5, 6, -12, 4],
    ]);
    expect(() => ctx.drawImage(image, 0.5, 0)).toThrow(/drawImage.*integer/);
    expect(() => ctx.drawImage(image, 0, 0, 8, 9)).toThrow(/drawImage.*multiples/);
    expect(() => ctx.drawImage(image, 0, 0, 4, 2.5, 1, 1, 4, 2)).toThrow(/drawImage.*integer/);
    expect(() => Reflect.apply(ctx.drawImage, ctx, [image, 1, 2, undefined])).toThrow(/drawImage.*arguments/);
    expect(methods.drawImage).toHaveBeenCalledTimes(3);
  });

  it('forwards integer rectangles and transforms and rejects fractions before drawing', () => {
    const { ctx, methods } = setup();
    ctx.save();
    ctx.translate(-1, 2);
    ctx.scale(-1, 2);
    ctx.fillRect(0, 1, 2, 3);
    ctx.clearRect(0, 1, 2, 3);
    ctx.restore();
    expect(methods.save).toHaveBeenCalledOnce();
    expect(methods.restore).toHaveBeenCalledOnce();
    expect(methods.translate).toHaveBeenCalledExactlyOnceWith(-1, 2);
    expect(methods.scale).toHaveBeenCalledExactlyOnceWith(-1, 2);
    expect(methods.fillRect).toHaveBeenCalledExactlyOnceWith(0, 1, 2, 3);
    expect(methods.clearRect).toHaveBeenCalledExactlyOnceWith(0, 1, 2, 3);
    expect(() => ctx.translate(0.5, 0)).toThrow(/translate.*integer/);
    expect(() => ctx.scale(1, Number.NaN)).toThrow(/scale.*integer/);
    expect(() => ctx.fillRect(0, 0, 1.5, 1)).toThrow(/fillRect.*integer/);
    expect(() => ctx.clearRect(0, 0, 1, 0.5)).toThrow(/clearRect.*integer/);
  });

  it('rejects a closed bitmap consistently in all three sprite overloads', () => {
    const { ctx, image, methods } = setup();
    Object.assign(image, { width: 0, height: 0 });
    methods.drawImage.mockImplementationOnce(() => {
      throw new DOMException('The image source is detached', 'InvalidStateError');
    });
    const error = new TypeError('mini subset: drawImage requires an open bitmap');
    expect(() => ctx.drawImage(image, 0, 0)).toThrow(error);
    expect(() => ctx.drawImage(image, 0, 0, 8, 6)).toThrow(error);
    expect(() => ctx.drawImage(image, 0, 0, 8, 6, 0, 0, 8, 6)).toThrow(error);
    expect(() => ctx.drawImage(image, 0.5, 0)).toThrow(error);
    expect(() => Reflect.apply(ctx.drawImage, ctx, [image, 0, 0, undefined])).toThrow(error);
    expect(methods.drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
  });

  it('only reads bitmap dimensions on the three-argument path if native drawing fails', () => {
    const { ctx, image, methods } = setup();
    const width = vi.fn(() => 8);
    Object.defineProperty(image, 'width', { get: width });
    ctx.drawImage(image, 0, 0);
    expect(width).not.toHaveBeenCalled();

    const error = new DOMException('Other draw error', 'InvalidStateError');
    methods.drawImage.mockImplementationOnce(() => {
      throw error;
    });
    expect(() => ctx.drawImage(image, 0, 0)).toThrow(error);
    expect(width).toHaveBeenCalledOnce();
  });

  it('rejects the 33rd save without changing either stack and reuses space after restoring', () => {
    const { ctx, methods } = setup();
    for (let depth = 0; depth < 31; depth++) ctx.save();
    ctx.textAlign = 'left';
    ctx.save();
    ctx.textAlign = 'center';

    expect(() => ctx.save()).toThrow(new RangeError('mini subset: save() depth 32 exceeded'));
    expect(methods.save).toHaveBeenCalledTimes(32);
    ctx.restore();
    expect(ctx.textAlign).toBe('left');
    ctx.save();
    expect(methods.save).toHaveBeenCalledTimes(33);

    for (let depth = 0; depth < 33; depth++) ctx.restore();
    expect(ctx.textAlign).toBe('start');
    expect(methods.restore).toHaveBeenCalledTimes(33);
  });

  it('uses nearest-neighbor source-over drawing and accepts solid colors and alpha', () => {
    const { ctx, raw } = setup();
    expect(ctx.imageSmoothingEnabled).toBe(false);
    expect(raw.imageSmoothingEnabled).toBe(false);
    expect(ctx.globalCompositeOperation).toBe('source-over');
    expect(raw.globalCompositeOperation).toBe('source-over');
    expect(() => Reflect.set(ctx, 'imageSmoothingEnabled', true)).toThrow('imageSmoothingEnabled');
    expect(() => Reflect.set(ctx, 'globalCompositeOperation', 'copy')).toThrow('globalCompositeOperation');
    for (const value of ['#abc', '#abcdef', '#abcdef7f', 'rgb(1, 2, 3)', 'rgba(1, 2, 3, .5)']) {
      ctx.fillStyle = value;
      expect(raw.fillStyle).toBe(value);
    }
    expect(() => (ctx.fillStyle = 'red')).toThrow('fillStyle');
    ctx.globalAlpha = 0.4;
    ctx.globalAlpha = -1;
    ctx.globalAlpha = Number.NaN;
    expect(ctx.globalAlpha).toBe(0.4);
  });
});

function setupRealm(origin = 'https://game.test', bundleUrl?: string) {
  const bitmap = { width: 8, height: 8, close: vi.fn() };
  const drawImage = vi.fn();
  const navigator = { getGamepads: vi.fn(() => [{ id: 'test controller' }]), gpu: {} };
  // The decoder is mocked, so only the PNG signature and dimensions are needed.
  const header = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d494844520000000800000008', 'hex'));
  const fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob([header]) }));
  const decode = vi.fn<(blob: Blob, options: ImageBitmapOptions) => Promise<typeof bitmap>>(async () => bitmap);
  const view = {
    origin,
    location: { origin: 'https://game.test' },
    HTMLCanvasElement: { prototype: { getContext: () => ({ drawImage }) } },
    GPUBufferUsage: { COPY_SRC: 4 },
    fetch,
    createImageBitmap: decode,
    performance: { timeOrigin: 0, now: () => 0 },
    navigator,
  };
  const canvas = {
    width: 320,
    height: 240,
    ownerDocument: {
      baseURI: 'https://game.test/',
      createElement: vi.fn(),
      defaultView: view,
    },
  } as unknown as HTMLCanvasElement;
  return { realm: installMiniRealm(canvas, { bundleUrl }), bitmap, drawImage, fetch, decode, navigator, view };
}

it('rejects bitmaps loaded in another Mini realm', async () => {
  const local = setupRealm();
  const foreign = setupRealm();
  const bitmap = await foreign.realm.loadImage('sprite.png');
  expect(() => local.realm.canvas.getContext('2d').drawImage(bitmap, 0, 0)).toThrow(
    new TypeError('mini subset: drawImage needs a bitmap from loadImage()'),
  );
  expect(local.drawImage).not.toHaveBeenCalled();
});

it('requires SDK bitmaps for drawing and before registering a font family', async () => {
  const { realm, bitmap, drawImage } = setupRealm();
  const context = realm.canvas.getContext('2d');
  const definition = { family: 'test-font', size: 8, lineHeight: 8, ascent: 8, atlas: 'font.png', glyphs: {} };
  const unsupported = { width: 8, height: 8 };

  expect(() => Reflect.apply(context.drawImage, context, [unsupported, 0, 0])).toThrow(
    'mini subset: drawImage needs a bitmap from loadImage()',
  );
  expect(drawImage).not.toHaveBeenCalled();
  expect(() => Reflect.apply(realm.registerBitmapFont, realm, [definition, unsupported])).toThrow(
    'mini subset: registerBitmapFont() needs a bitmap from loadImage()',
  );

  const loaded = await realm.loadImage('font.png');
  context.drawImage(loaded, 0, 0);
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 0, 0);
  realm.registerBitmapFont(definition, loaded);
  expect(context.font).toBe('8px test-font');
});

it('keeps browser controller polling on the host', () => {
  const { navigator } = setupRealm();
  expect(navigator.getGamepads()).toEqual([]);
});

it('rejects WebGPU entry points by name in Mini frames', () => {
  const { navigator, view } = setupRealm();
  expect(() => navigator.gpu).toThrow('mini subset: navigator.gpu is not available');
  expect(() => view.GPUBufferUsage).toThrow('mini subset: GPUBufferUsage is not available');
});

it.each(['https://reader@game.test/bundle/', 'https://:password@game.test/bundle/'])(
  'rejects a bundle URL with credentials before installing the realm (%s)',
  (bundleUrl) => {
    expect(() => setupRealm('https://game.test', bundleUrl)).toThrow(/bundle URL.*credentials/);
  },
);

it('reads PNGs in opaque game frames from the document origin with anonymous CORS', async () => {
  const { realm, bitmap, fetch } = setupRealm('null', 'https://game.test/bundle/');

  expect(() => setupRealm('null', 'https://other.test/bundle/')).toThrow('bundle URL must be a same-origin');
  await expect(realm.loadImage('sprites/player.png')).resolves.toBe(bitmap);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(new URL('https://game.test/bundle/sprites/player.png'), {
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
  });
});

it('decodes Mini PNGs without applying embedded color profiles', async () => {
  const { realm, decode } = setupRealm();

  await realm.loadImage('sprite.png');

  expect(decode).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), { colorSpaceConversion: 'none' });
});

it('keeps the encoded PNG pixels and dimensions when the image declares EXIF rotation', async () => {
  const { realm, fetch, decode } = setupRealm();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8DwHwQBEPgD/U6VwW8AAAAASUVORK5CYII=',
    'base64',
  );
  const exif = Buffer.from('0000001a6558496649492a0008000000010012010300010000000600000000000000b7481129', 'hex');
  // A 2×1 PNG with orientation 6 (90 degrees clockwise) after the IHDR chunk.
  const oriented = new Blob([png.subarray(0, 33), exif, png.subarray(33)]);
  fetch.mockResolvedValueOnce({ ok: true, blob: async () => oriented });

  vi.stubGlobal('Blob', Blob);
  try {
    await realm.loadImage('sprite.png');
    expect(Buffer.from(await decode.mock.calls[0]![0].arrayBuffer())).toEqual(png);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('names the bundle PNG when its pixels cannot be decoded', async () => {
  const { realm, decode } = setupRealm();
  const cause = new DOMException('The source image could not be decoded.', 'InvalidStateError');
  decode.mockRejectedValueOnce(cause);

  await expect(realm.loadImage('sprites/broken.png')).rejects.toMatchObject({
    name: 'TypeError',
    message: 'mini subset: loadImage sprites/broken.png has invalid PNG pixels',
    cause,
  });
});

it('encodes bundle PNG file names containing spaces and punctuation', async () => {
  const { realm, bitmap, fetch } = setupRealm('https://game.test', 'https://game.test/bundle/');

  await expect(realm.loadImage('./ sprite art/player #1.PNG')).resolves.toBe(bitmap);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(new URL('https://game.test/bundle/%20sprite%20art/player%20%231.PNG'), {
    mode: 'same-origin',
    redirect: 'error',
  });
  for (const path of ['../sprite.png', '/sprite.png', 'sprites\\player.png', 'sprite.png\n']) {
    await expect(realm.loadImage(path)).rejects.toThrow('loadImage requires a bundle-relative PNG path');
  }
  expect(fetch).toHaveBeenCalledOnce();
});
