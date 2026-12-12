import { Blob } from 'node:buffer';

import { PROFILES } from '@ogm/contracts/browser';
import { describe, expect, it, vi } from 'vitest';

import { createMiniContext, installMiniRealm } from './shim.js';
import subset from './subset.json' with { type: 'json' };

class TestBitmap implements ImageBitmap {
  width = 8;
  height = 6;

  close() {
    this.width = 0;
    this.height = 0;
  }
}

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
    canvas: { ownerDocument: { defaultView: { ImageBitmap: TestBitmap } } },
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'multiply',
    globalAlpha: 1,
    fillStyle: '#000000',
  };
  const ctx = createMiniContext(raw as unknown as CanvasRenderingContext2D);
  const image = new TestBitmap();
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

  it('reports the same closed bitmap error in each sprite overload', () => {
    const { ctx, image, methods } = setup();
    image.close();
    const error = new TypeError('mini subset: drawImage requires an open bitmap');
    expect(() => ctx.drawImage(image, 0, 0)).toThrow(error);
    expect(() => ctx.drawImage(image, 0, 0, 8, 6)).toThrow(error);
    expect(() => ctx.drawImage(image, 0, 0, 8, 6, 0, 0, 8, 6)).toThrow(error);
    expect(() => Reflect.apply(ctx.drawImage, ctx, [{ width: 8, height: 6 }, 0, 0])).toThrow(error);
    expect(methods.drawImage).not.toHaveBeenCalled();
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

function setupRealm(origin: string) {
  const { raw } = setup();
  const navigator = {};
  const fetch = vi.fn();
  const createImageBitmap = vi.fn();
  const view = {
    origin,
    HTMLCanvasElement: { prototype: { getContext: () => raw } },
    navigator,
    performance,
    fetch,
    createImageBitmap,
  };
  const canvas = {
    width: 320,
    height: 240,
    ownerDocument: { baseURI: `${origin}/`, defaultView: view, createElement: vi.fn() },
  } as unknown as HTMLCanvasElement;
  return { mini: installMiniRealm(canvas), view, navigator, fetch, createImageBitmap };
}

it('guards explicitly blocked globals even when the browser lacks them', () => {
  const { view } = setupRealm('http://games.test');
  expect(() => Reflect.get(view, 'ImageBitmap')).toThrow(new TypeError('mini subset: ImageBitmap is not available'));
  for (const member of subset.blockedGlobals) {
    const expected = new TypeError(`mini subset: ${member} is not available`);
    expect(() => Reflect.get(view, member)).toThrow(expected);
    expect(() => Reflect.set(view, member, undefined)).toThrow(expected);
  }
});

it('guards blocked navigator members even when the browser lacks them', () => {
  const { navigator } = setupRealm('http://games.test');
  for (const member of ['sendBeacon', 'serviceWorker']) {
    const expected = new TypeError(`mini subset: navigator.${member} is not available`);
    expect(() => Reflect.get(navigator, member)).toThrow(expected);
    expect(() => Reflect.set(navigator, member, undefined)).toThrow(expected);
  }
});

it('reports a PNG with invalid pixel data as a Mini TypeError', async () => {
  const { mini, fetch, createImageBitmap } = setupRealm('https://games.test');
  const header = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1);
  fetch.mockResolvedValue({ ok: true, blob: async () => new Blob([header]) });
  createImageBitmap.mockRejectedValue(new DOMException('Could not decode PNG', 'InvalidStateError'));
  await expect(mini.loadImage('truncated.png')).rejects.toMatchObject({
    name: 'TypeError',
    message: 'mini subset: loadImage truncated.png has invalid PNG pixels',
  });
});
