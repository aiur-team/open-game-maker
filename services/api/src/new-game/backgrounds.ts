import { createHash } from 'node:crypto';

import sharp from 'sharp';

// Kevin, 2026-12-20: "The background prompt always asks for a calm middle. Check it in code on the result (detail in
// the logo's area against the edges) and retry once if it fails." The logo's area is the Thumbnail rule's open centre
// (skills/gm-new-game/references/game-media.md): the middle 50% of the width and 45% of the height.
const sample = { width: 240, height: 160 };
const middle = { left: 0.25, right: 0.75, top: 0.275, bottom: 0.725 };
/** The middle may carry at most this share of the edges' detail. */
export const calmRatio = 0.6;
/** Below this mean step in brightness (0-255) the middle is calm whatever the edges hold. */
const quietDetail = 4;

/** Mean brightness change between neighbouring pixels, in the logo's area and around it. */
export async function middleDetail(png: Buffer): Promise<{ middle: number; edges: number }> {
  const { data } = await sharp(png)
    .flatten({ background: '#000000' })
    .greyscale()
    .resize(sample.width, sample.height, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sums = { middle: 0, middleCount: 0, edges: 0, edgesCount: 0 };
  for (let y = 0; y < sample.height - 1; y++) {
    for (let x = 0; x < sample.width - 1; x++) {
      const at = y * sample.width + x;
      const step = Math.abs(data[at + 1]! - data[at]!) + Math.abs(data[at + sample.width]! - data[at]!);
      const inside =
        x >= sample.width * middle.left &&
        x < sample.width * middle.right &&
        y >= sample.height * middle.top &&
        y < sample.height * middle.bottom;
      if (inside) {
        sums.middle += step;
        sums.middleCount++;
      } else {
        sums.edges += step;
        sums.edgesCount++;
      }
    }
  }
  return { middle: sums.middle / sums.middleCount, edges: sums.edges / sums.edgesCount };
}

export async function hasCalmMiddle(png: Buffer): Promise<boolean> {
  const detail = await middleDetail(png);
  return detail.middle < quietDetail || detail.middle <= detail.edges * calmRatio;
}

/** The broker request id of a background's one retry: its own files, so the first render's cleanup cannot race it. */
export function calmRetryId(id: string): string {
  const hex = createHash('sha256').update(`${id}:calm`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const backgroundFile = (id: string) => `${id}-background.png`;
