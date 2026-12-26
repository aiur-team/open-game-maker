import { createHash } from 'node:crypto';

import sharp from 'sharp';

import { madePicture, madePictureDirectory } from '../pictures/made-pictures.js';

const MAX_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 1_500_000;
let active = 0;
const waiting: Array<() => void> = [];
const MAX_WAITING = 32;

/** Make a bounded compatibility image for builds published before display variants existed. */
export async function loadingFallback(response: Response, gamesRoot: string): Promise<Uint8Array | null> {
  if (active >= 2) {
    if (waiting.length >= MAX_WAITING) {
      await response.body?.cancel();
      return null;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    active++;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    release();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_SOURCE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const source = Buffer.concat(chunks, length);
    if (!source.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return null;
    // Named by the original's bytes: a viewer only gets the copy of a picture they were just allowed to read.
    const recipe = `loading-v1:${createHash('sha256').update(source).digest('hex')}`;
    return new Uint8Array(await madePicture(madePictureDirectory(gamesRoot), recipe, () => smaller(source)));
  } catch {
    await reader.cancel().catch(() => undefined);
  } finally {
    release();
  }
  return null;
}

async function smaller(source: Buffer): Promise<Buffer> {
  for (const size of [960, 640, 480]) {
    const image = await sharp(source, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 6 })
      .toBuffer();
    if (image.length <= MAX_OUTPUT_BYTES) return image;
  }
  throw new Error('loading_picture_too_large');
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else active--;
}
