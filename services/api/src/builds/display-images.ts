import { createHash, randomUUID } from 'node:crypto';
import { access, link, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';

import { madePicture, madePictureDirectory } from '../pictures/made-pictures.js';

const WIDTHS = [320, 640, 960, 1440, 2048];
const FORMATS = ['avif', 'webp', 'png'] as const;
type Format = (typeof FORMATS)[number];
export const SOCIAL_IMAGE_WIDTH = 1200;
export const SOCIAL_IMAGE_HEIGHT = 630;
const SOCIAL_PATH = /^media\/ogm-variants\/[a-f0-9]{64}\.(?:jpg|png)$/u;

export type DisplayImage = {
  width: number;
  height: number;
  sources: Record<Format, { width: number; path: string }[]>;
  social?: string;
};

async function writeVariantFile(output: string, bytes: Buffer, ext: string): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const name = `${hash}.${ext}`;
  const target = join(output, name);
  const temporary = join(output, `.tmp-${randomUUID()}`);
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    try {
      await link(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readFile(target)).equals(bytes)) throw error;
    }
  } finally {
    await rm(temporary, { force: true });
  }
  return `media/ogm-variants/${name}`;
}

async function encodeSocialImage(input: Buffer): Promise<Buffer> {
  return sharp(input, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: SOCIAL_IMAGE_WIDTH, height: SOCIAL_IMAGE_HEIGHT, fit: 'cover', position: 'centre' })
    .flatten({ background: '#282828' })
    .jpeg({ quality: 85 })
    .toBuffer();
}

const socialImage = (input: Buffer, gamesRoot: string | undefined) =>
  once(gamesRoot, input, 'social', () => encodeSocialImage(input));

/* Publishing again, or publishing another game with the same art, must not encode the same pictures again. */
function once(gamesRoot: string | undefined, input: Buffer, shape: string, make: () => Promise<Buffer>) {
  if (!gamesRoot) return make();
  const recipe = `display-v1:${createHash('sha256').update(input).digest('hex')}:${shape}`;
  return madePicture(madePictureDirectory(gamesRoot), recipe, make);
}

/** Build content-addressed display media for a published build. `{ kept }` reuses pictures encoded before. */
export async function makeDisplayImages(
  build: string | { kept: string },
  logo?: string,
  loading: readonly string[] = [],
  variants: readonly string[] = [],
  skip: readonly string[] = [],
): Promise<Record<string, DisplayImage>> {
  const root = typeof build === 'string' ? build : build.kept;
  // A kept build lies at games root / game / build, and its pictures are kept under that root.
  const gamesRoot = typeof build === 'string' ? undefined : join(root, '..', '..');
  const media = join(root, 'media');
  const output = join(media, 'ogm-variants');
  const entries: { name: string; path: string; isFile: boolean }[] = [];
  const scan = async (directory: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (prefix === '' && entry.name === 'ogm-variants') continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await scan(join(directory, entry.name), relative);
      else entries.push({ name: relative, path: join(directory, entry.name), isFile: entry.isFile() });
    }
  };
  await scan(media, '');
  const images: Record<string, DisplayImage> = {};
  let outputCreated = false;
  for (const entry of entries) {
    if (
      !entry.isFile ||
      skip.includes(`media/${entry.name}`) ||
      (entry.name !== 'thumbnail.png' &&
        `media/${entry.name}` !== logo &&
        !loading.includes(`media/${entry.name}`) &&
        !variants.includes(`media/${entry.name}`)) ||
      !['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(extname(entry.name).toLowerCase())
    )
      continue;
    const input = await readFile(entry.path);
    const meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height) throw new Error('display_image_invalid');
    const { width: sourceWidth, height: sourceHeight } = meta.autoOrient ?? meta;
    const widths = WIDTHS.filter((width) => width < sourceWidth);
    widths.push(Math.min(sourceWidth, WIDTHS[WIDTHS.length - 1]!));
    const sources: DisplayImage['sources'] = { avif: [], webp: [], png: [] };
    if (!outputCreated) {
      // Never `recursive`: `media` held the picture just read, so if it is gone the build was removed and must stay gone.
      await mkdir(output).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      outputCreated = true;
    }
    for (const width of widths) {
      for (const format of FORMATS) {
        const bytes = await once(gamesRoot, input, `${width}.${format}`, () =>
          sharp(input, { limitInputPixels: 40_000_000 }).rotate().resize({ width }).toFormat(format).toBuffer(),
        );
        sources[format].push({ width, path: await writeVariantFile(output, bytes, format) });
      }
    }
    const social =
      entry.name === 'thumbnail.png'
        ? await writeVariantFile(output, await socialImage(input, gamesRoot), 'jpg')
        : undefined;
    images[`media/${entry.name}`] = {
      width: sourceWidth,
      height: sourceHeight,
      sources,
      ...(social ? { social } : {}),
    };
  }
  return images;
}

/** Return the build's 1200x630 social preview variant, creating it from `media/thumbnail.png` for older builds. */
export async function ensureSocialImage(root: string, gamesRoot?: string): Promise<string | undefined> {
  try {
    const raw = await readFile(join(root, '.ogm-display.json'), 'utf8');
    const parsed = JSON.parse(raw) as { images?: Record<string, { social?: unknown }> };
    const existing = parsed.images?.['media/thumbnail.png']?.social;
    if (typeof existing === 'string' && SOCIAL_PATH.test(existing)) {
      await access(join(root, existing));
      return existing;
    }
  } catch {
    // Fall through to build from thumbnail.png when sidecar is missing or predates social variants.
  }
  try {
    const bytes = await socialImage(await readFile(join(root, 'media', 'thumbnail.png')), gamesRoot);
    const output = join(root, 'media', 'ogm-variants');
    await mkdir(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    return await writeVariantFile(output, bytes, 'jpg');
  } catch {
    return undefined;
  }
}

/** The address of a build's link preview picture, when it has one. */
export function socialImageEntry(
  images: Record<string, DisplayImage> | undefined,
  pending: boolean | undefined,
  assetUrl: (path: string) => string,
): { socialImageUrl?: string } {
  const path = pending ? undefined : images?.['media/thumbnail.png']?.social;
  return typeof path === 'string' && /^(?:\/a\/|media\/ogm-variants\/)[a-f0-9]{64}\.(?:jpg|png)$/u.test(path)
    ? { socialImageUrl: assetUrl(path) }
    : {};
}

/** The same picture with every variant's address passed through `to`. */
export function mapImagePaths(image: DisplayImage, to: (path: string) => string): DisplayImage {
  return {
    ...image,
    ...(image.social ? { social: to(image.social) } : {}),
    sources: Object.fromEntries(
      Object.entries(image.sources).map(([format, entries]) => [
        format,
        entries.map((entry) => ({ ...entry, path: to(entry.path) })),
      ]),
    ) as DisplayImage['sources'],
  };
}

// A new build's manifest art, marked so readers use the originals until the variants exist.
export async function writePendingDisplay(target: string, manifest: Record<string, unknown>): Promise<void> {
  const keys = ['logo', 'logoInArt', 'loading', 'images', 'uiLibrary', 'genres', 'description', 'tags'];
  await writeFile(
    join(target, '.ogm-display.json'),
    JSON.stringify({ ...Object.fromEntries(keys.map((key) => [key, manifest[key]])), pending: true }),
  );
}
