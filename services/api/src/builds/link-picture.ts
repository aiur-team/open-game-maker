import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';

/** The picture a chat app shows for a link to a game. */
const WIDTH = 1200;
const HEIGHT = 630;
/** The logo stays inside the square that some chat apps cut from the middle, and as far from the edges as on a card. */
const LOGO_BOX = { width: 600, height: 516 };
/** Some chat apps skip a larger picture. */
const MAX_BYTES = 300_000;
/** Below this WCAG contrast between the logo and the art it covers, a soft halo goes behind the logo. */
const MIN_CONTRAST = 1.5;
const LIMIT = { limitInputPixels: 40_000_000 };

/** Goes up when the picture of the same build changes, so that builds with an older one get a new one. */
export const LINK_PICTURE_VERSION = 2;

/** The logo that the app lays over the build's thumbnail; none when the art already has the title in it. */
export async function linkPictureLogo(root: string): Promise<Buffer | undefined> {
  const read = async (name: string) =>
    JSON.parse(await readFile(join(root, name), 'utf8').catch(() => '{}')) as Record<string, unknown>;
  try {
    const { logo, logoInArt } = { ...(await read('manifest.json')), ...(await read('.ogm-display.json')) };
    const path = typeof logo === 'string' && /^media\/[a-zA-Z0-9_-]+\.(png|webp|svg)$/u.test(logo) ? logo : undefined;
    return path && logoInArt !== true ? await readFile(join(root, path)) : undefined;
  } catch {
    return undefined;
  }
}

/** The logo without its empty edges, as large as its box allows, in the middle of an empty picture. */
async function logoLayer(file: Buffer): Promise<Buffer | undefined> {
  const { format, width: w, height: h } = await sharp(file, LIMIT).metadata();
  // A vector logo is drawn at the size it is shown, not enlarged from its nominal one.
  const density = format === 'svg' ? Math.min(2400, Math.max(72, (72 * WIDTH) / Math.max(w, h))) : undefined;
  const { data, info } = await sharp(file, { ...LIMIT, ...(density ? { density } : {}) })
    .rotate()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true });
  let [left, top, right, bottom] = [info.width, info.height, -1, -1];
  for (let y = 0; y < info.height; y += 1)
    for (let x = 0; x < info.width; x += 1)
      if (data[(y * info.width + x) * 4 + 3]! > 16) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
  if (right < 0) return;
  const input = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .resize({ ...LOGO_BOX, fit: 'inside' })
    .png()
    .toBuffer();
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background: '#0000' } })
    .composite([{ input, gravity: 'centre' }])
    .raw()
    .toBuffer();
}

const LINEAR = Float64Array.from({ length: 256 }, (_, value) =>
  value <= 10 ? value / 3295 : ((value / 255 + 0.055) / 1.055) ** 2.4,
);

/** Relative luminance (WCAG) of the part of an RGB(A) picture that the logo covers. */
function luminance(pixels: Buffer, channels: number, logo: Buffer): number {
  let [sum, covered] = [0, 0];
  for (let at = 0; at < WIDTH * HEIGHT; at += 1) {
    const alpha = logo[at * 4 + 3]!;
    if (!alpha) continue;
    const pixel = at * channels;
    const [r, g, b] = [LINEAR[pixels[pixel]!]!, LINEAR[pixels[pixel + 1]!]!, LINEAR[pixels[pixel + 2]!]!];
    sum += alpha * (0.2126 * r + 0.7152 * g + 0.0722 * b);
    covered += alpha;
  }
  return sum / covered;
}

async function withLogo(art: Buffer, file: Buffer): Promise<Buffer | undefined> {
  const logo = await logoLayer(file);
  if (!logo) return;
  const raw = { width: WIDTH, height: HEIGHT };
  const layers: OverlayOptions[] = [{ input: logo, raw: { ...raw, channels: 4 } }];
  const [own, behind] = [luminance(logo, 4, logo), luminance(art, 3, logo)];
  if ((Math.max(own, behind) + 0.05) / (Math.min(own, behind) + 0.05) < MIN_CONTRAST) {
    const shape = await sharp(logo, { raw: { ...raw, channels: 4 } })
      .extractChannel(3)
      .blur(12)
      .raw()
      .toBuffer();
    // By hand: sharp would strengthen the shape before it blurs it.
    for (let at = 0; at < shape.length; at += 1) shape[at] = Math.min(255, shape[at]! * 2.5);
    // The halo is dark behind a light logo and light behind a dark one (0.18: the middle between black and white).
    const input = await sharp({ create: { ...raw, channels: 3, background: own > 0.18 ? '#000' : '#fff' } })
      .joinChannel(shape, { raw: { ...raw, channels: 1 } })
      .png()
      .toBuffer();
    layers.unshift({ input });
  }
  const picture = await sharp(art, { raw: { ...raw, channels: 3 } })
    .composite(layers)
    .removeAlpha()
    .raw()
    .toBuffer();
  for (let quality = 85; ; quality -= 10) {
    const bytes = await sharp(picture, { raw: { ...raw, channels: 3 } })
      .jpeg({ quality })
      .toBuffer();
    if (bytes.length <= MAX_BYTES || quality <= 35) return bytes;
  }
}

/** The 1200x630 JPEG for links to a game: its thumbnail with its logo on it. */
export async function encodeLinkPicture(thumbnail: Buffer, logo?: Buffer): Promise<Buffer> {
  const art = sharp(thumbnail, LIMIT)
    .rotate()
    .resize({ width: WIDTH, height: HEIGHT, fit: 'cover', position: 'centre' })
    .flatten({ background: '#282828' });
  try {
    const pixels = logo && (await art.clone().toColourspace('srgb').raw({ depth: 'uchar' }).toBuffer());
    const picture = pixels && (await withLogo(pixels, logo));
    if (picture) return picture;
  } catch {
    // A logo that cannot be read must not cost the link its picture.
  }
  return art.jpeg({ quality: 85 }).toBuffer();
}
