import sharp from 'sharp';

import type { FrameRect } from './qa-play-check.js';

/** A thumbnail's cells each way. */
export const THUMB = 96;

/* The last thumbnail made of a shot: comparing every input shot with every idle one asks for the same ones (#4400). */
const thumbnails = new WeakMap<Buffer, { key: string; pixels: Promise<Buffer> }>();

/** Downscaled RGB pixels of the frame, or of one area of it, so the comparison ignores sub-pixel noise and stays fast. */
export function thumbnail(png: Buffer, area?: FrameRect): Promise<Buffer> {
  const key = JSON.stringify(area ?? null);
  const made = thumbnails.get(png);
  if (made?.key === key) return made.pixels;
  const pixels = shrink(png, area);
  thumbnails.set(png, { key, pixels });
  return pixels;
}

async function shrink(png: Buffer, area?: FrameRect): Promise<Buffer> {
  let image = sharp(png);
  if (area) {
    const { width = 1, height = 1 } = await image.metadata();
    const left = Math.min(width - 1, Math.floor(area.left * width));
    const top = Math.min(height - 1, Math.floor(area.top * height));
    image = sharp(
      await image
        .extract({
          left,
          top,
          width: Math.max(1, Math.min(width - left, Math.ceil(area.width * width))),
          height: Math.max(1, Math.min(height - top, Math.ceil(area.height * height))),
        })
        .toBuffer(),
    );
  }
  return image.resize(THUMB, THUMB, { fit: 'fill' }).removeAlpha().raw().toBuffer();
}
