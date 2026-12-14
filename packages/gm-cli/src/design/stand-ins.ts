import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Part } from './scaffold.js';

/** Image parts larger than this share of the screen are scene art: keep only their colour layout. */
const DETAIL_LIMIT = 0.1;

/**
 * Cut a replaceable stand-in for each illustrated part from the source image, so the artboard can be compared with
 * the image while its assets are still being found. Small parts are exact crops; large ones (backgrounds, frames,
 * effects) are reduced to a coarse colour field, so they never carry the layout the measured boxes must reproduce.
 */
export async function cutStandIns(source: string, parts: Part[], width: number, height: number, out: string) {
  const dir = join(out, 'stand-ins');
  const result: Part[] = [];
  for (const part of parts) {
    if (part.kind !== 'image') {
      result.push(part);
      continue;
    }
    await mkdir(dir, { recursive: true });
    const file = `stand-ins/${part.name}.png`;
    let image = sharp(source)
      .rotate()
      .removeAlpha()
      .extract({ left: part.x, top: part.y, width: part.width, height: part.height });
    if (part.width * part.height > width * height * DETAIL_LIMIT) {
      const coarse = await image
        .resize(Math.max(1, Math.round(part.width / 24)), Math.max(1, Math.round(part.height / 24)))
        .png()
        .toBuffer();
      image = sharp(coarse).resize(part.width, part.height, { kernel: 'cubic' });
    }
    await image.png().toFile(join(out, file));
    result.push({ ...part, standIn: file });
  }
  return result;
}
