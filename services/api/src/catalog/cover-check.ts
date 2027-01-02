import { stat } from 'node:fs/promises';

import sharp from 'sharp';

import type { ThumbnailSource } from './thumbnail-cache.js';

/** Of the picture's drawn pixels: fewer in colour, or more of one shade, and it does not show what a pack looks like. */
const IN_COLOUR = 0.05;
/** Between a pixel's strongest and weakest channel: muted art has little more than this, grey art less. */
const COLOUR = 30;
const ONE_SHADE = 0.92;
/** Of the whole picture: less than this drawn is as good as nothing. */
const DRAWN = 0.04;

async function frameShowsArt(file: string | Buffer, page: number): Promise<boolean> {
  const { data, info } = await sharp(file, { page, limitInputPixels: 100_000_000 })
    /* Nearest: mixing neighbours would invent shades that the art does not have. */
    .resize(64, 64, { fit: 'inside', kernel: 'nearest' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const shades = new Map<number, number>();
  let [drawn, coloured] = [0, 0];
  for (let at = 0; at < data.length; at += info.channels) {
    const [red, green, blue, alpha] = data.subarray(at, at + 4) as unknown as [number, number, number, number];
    if (alpha < 128) continue;
    drawn += 1;
    if (Math.max(red, green, blue) - Math.min(red, green, blue) > COLOUR) coloured += 1;
    const shade = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    shades.set(shade, (shades.get(shade) ?? 0) + 1);
  }
  return (
    drawn >= DRAWN * info.width * info.height &&
    coloured >= IN_COLOUR * drawn &&
    Math.max(...shades.values()) <= ONE_SHADE * drawn
  );
}

async function look(input: ThumbnailSource): Promise<boolean> {
  try {
    const file = typeof input === 'string' || Buffer.isBuffer(input) ? input : await input.load();
    if (await frameShowsArt(file, 0)) return true;
    /* An animation can begin with an empty frame. */
    const { pages = 1 } = await sharp(file).metadata();
    return pages > 1 && (await frameShowsArt(file, Math.floor(pages / 2)));
  } catch {
    /* A file that cannot be read shows nothing. */
    return false;
  }
}

const seen = new Map<string, boolean>();
let last: Promise<unknown> = Promise.resolve();

/**
 * Whether a picture can stand for its pack (#5287). Grey figures, black silhouettes, sheets of tiny thumbnails and
 * almost blank tiles cannot. Art from seven packs has colour on 11% of its pixels or more, grey art on none.
 * One picture at a time, since a sheet can take hundreds of megabytes, and a file that did not change only once.
 */
export async function showsArt(input: ThumbnailSource): Promise<boolean> {
  const info = typeof input === 'string' ? await stat(input).catch(() => undefined) : undefined;
  const key = info && `${input as string}:${info.size}:${info.mtimeMs}`;
  const known = key ? seen.get(key) : undefined;
  if (known !== undefined) return known;
  const turn = last.then(() => look(input));
  last = turn;
  const shows = await turn;
  if (key) {
    if (seen.size >= 5_000) seen.clear();
    seen.set(key, shows);
  }
  return shows;
}
