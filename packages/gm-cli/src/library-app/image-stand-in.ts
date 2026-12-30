import type { AssetMetadata } from '@ogm/contracts';
import sharp from 'sharp';

/** More would not fit in memory as raw pixels. */
const MAX_PIXELS = 100_000_000;
const MARK = [255, 0, 200, 255] as const;
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

type Size = { width: number; height: number };
type Grid = { frame_w: number; frame_h: number; cols: number; rows: number; spacing_px?: number; margin_px?: number };

/** The frames of one file, as the asset's card counts them; a picture without frames is one frame. */
function gridOf(sprite: NonNullable<AssetMetadata['sprite']> | undefined, path: string, size: Size): Grid {
  const own = (sprite?.animations ?? []).flatMap(({ sheets }) => sheets ?? []).find((sheet) => sheet.path === path);
  return own ?? sprite?.sheet ?? { frame_w: size.width, frame_h: size.height, cols: 1, rows: 1 };
}

const raw = (image: ReturnType<typeof sharp>) => image.ensureAlpha().toColourspace('srgb').raw().toBuffer();

/**
 * A picture with the size and frames of an original that stays at the studio: its preview, with a border around each
 * frame and stripes over it, so that nobody takes it for the art.
 */
export async function imageStandIn(
  size: Size,
  preview: Buffer | undefined,
  options: { path: string; meta?: AssetMetadata },
): Promise<Buffer | undefined> {
  const { width, height } = size;
  if (width * height > MAX_PIXELS) return undefined;
  const grid = gridOf(options.meta?.sprite, options.path, size);
  const { frame_w: w, frame_h: h, spacing_px: gap = 0, margin_px: margin = 0 } = grid;
  const shown = preview && (await sharp(preview).metadata());
  const frames = grid.cols * grid.rows;
  /* A preview with the shape of the whole sheet shows the sheet, so its frames fall on the frames here. */
  const whole = shown && frames > 1 && Math.abs((shown.width / shown.height) * (height / width) - 1) < 0.05;
  const canvas = whole
    ? await raw(sharp(preview).resize(width, height, { fit: 'fill' }))
    : Buffer.alloc(width * height * 4);
  const frame =
    preview && !whole ? await raw(sharp(preview).resize(w, h, { fit: 'contain', background: CLEAR })) : undefined;
  for (let at = 0; at < frames; at += 1) {
    const left = margin + (at % grid.cols) * (w + gap);
    const top = margin + Math.floor(at / grid.cols) * (h + gap);
    for (let y = 0; y < h && top + y < height; y += 1) {
      for (let x = 0; x < w && left + x < width; x += 1) {
        const target = ((top + y) * width + left + x) * 4;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || (x + y) % 8 === 0) canvas.set(MARK, target);
        else if (frame) frame.copy(canvas, target, (y * w + x) * 4, (y * w + x) * 4 + 4);
      }
    }
  }
  return sharp(canvas, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}
