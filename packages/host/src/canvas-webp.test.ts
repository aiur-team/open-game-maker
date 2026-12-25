import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installCanvasWebp } from './canvas-webp.js';

const canvas = HTMLCanvasElement.prototype;
const native = { toBlob: canvas.toBlob, toDataURL: canvas.toDataURL };
/** A browser that encodes only these types and, as the standard says, answers any other with PNG. */
function browserWith(...types: string[]) {
  const pick = (type?: string) => (type && types.includes(type) ? type : 'image/png');
  canvas.toBlob = vi.fn((callback: BlobCallback, type?: string) => callback(new Blob(['x'], { type: pick(type) })));
  canvas.toDataURL = vi.fn((type?: string) => `data:${pick(type)};base64,eA==`);
}
const blobType = (type?: string, quality?: number) =>
  new Promise((resolve) => document.createElement('canvas').toBlob((blob) => resolve(blob?.type), type, quality));

beforeEach(() => browserWith('image/png', 'image/jpeg'));
afterEach(() => void Object.assign(canvas, native));

it('gives a published game the type it insists on where the browser cannot encode WebP', async () => {
  expect(await blobType('image/webp', 0.8)).toBe('image/png');
  const { toBlob } = canvas;
  installCanvasWebp();
  expect(await blobType('image/webp', 0.8)).toBe('image/webp');
  expect(toBlob).toHaveBeenLastCalledWith(expect.any(Function), 'image/jpeg', 0.8);
  expect(document.createElement('canvas').toDataURL('image/webp', 0.6)).toBe('data:image/webp;base64,eA==');
});

it('leaves other types, and WebP without a quality, to the browser', async () => {
  installCanvasWebp();
  expect(await blobType('image/png')).toBe('image/png');
  expect(await blobType('image/jpeg', 0.8)).toBe('image/jpeg');
  expect(await blobType('image/webp')).toBe('image/png');
});

it('changes nothing in a browser that encodes WebP', () => {
  browserWith('image/png', 'image/jpeg', 'image/webp');
  const { toBlob, toDataURL } = canvas;
  installCanvasWebp();
  expect(canvas.toBlob).toBe(toBlob);
  expect(canvas.toDataURL).toBe(toDataURL);
});

it('leaves a canvas that cannot encode at all alone, however often it is installed', () => {
  canvas.toDataURL = vi.fn(() => null as unknown as string);
  const { toDataURL } = canvas;
  installCanvasWebp();
  installCanvasWebp();
  expect(canvas.toDataURL).toBe(toDataURL);
});
