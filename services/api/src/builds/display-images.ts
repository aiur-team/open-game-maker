import { createHash, randomUUID } from 'node:crypto';
import { access, link, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import sharp from 'sharp';

import { madePicture, madePictureDirectory } from '../pictures/made-pictures.js';
import { encodeLinkPicture, LINK_PICTURE_VERSION, linkPictureLogo } from './link-picture.js';

const WIDTHS = [320, 640, 960, 1440, 2048];
const FORMATS = ['avif', 'webp', 'png'] as const;
type Format = (typeof FORMATS)[number];
const SOCIAL_PATH = /^media\/ogm-variants\/[a-f0-9]{64}\.(?:jpg|png)$/u;

export type DisplayImage = {
  width: number;
  height: number;
  sources: Record<Format, { width: number; path: string }[]>;
  /** The picture for links to the game; one without the current version is not used. */
  social?: string;
  socialVersion?: number;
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

async function linkPicture(root: string, thumbnail: Buffer, gamesRoot: string | undefined): Promise<Buffer> {
  const logo = await linkPictureLogo(root);
  const mark = logo ? createHash('sha256').update(logo).digest('hex') : 'none';
  return once(gamesRoot, thumbnail, `link-v${LINK_PICTURE_VERSION}:${mark}`, () => encodeLinkPicture(thumbnail, logo));
}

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
        ? await writeVariantFile(output, await linkPicture(root, input, gamesRoot), 'jpg')
        : undefined;
    images[`media/${entry.name}`] = {
      width: sourceWidth,
      height: sourceHeight,
      sources,
      ...(social ? { social, socialVersion: LINK_PICTURE_VERSION } : {}),
    };
  }
  return images;
}

/** A build's files never change, and its picture is asked for with every preview of a link. */
const madeSocial = new Map<string, Promise<string | undefined>>();

/** The build's 1200x630 link preview picture, made here for a build that has none of the current version. */
export async function ensureSocialImage(root: string, gamesRoot?: string): Promise<string | undefined> {
  const present = (path: string) =>
    access(join(root, path)).then(
      () => path,
      () => undefined,
    );
  try {
    const raw = await readFile(join(root, '.ogm-display.json'), 'utf8');
    const { images } = JSON.parse(raw) as { images?: Record<string, DisplayImage> };
    const { social, socialVersion } = images?.['media/thumbnail.png'] ?? {};
    if (socialVersion === LINK_PICTURE_VERSION && typeof social === 'string' && SOCIAL_PATH.test(social)) {
      const existing = await present(social);
      if (existing) return existing;
    }
  } catch {
    // Fall through to build from thumbnail.png when sidecar is missing or predates social variants.
  }
  const made = await madeSocial.get(root);
  if (made && (await present(made))) return made;
  const making = makeSocialImage(root, gamesRoot);
  madeSocial.set(root, making);
  return making;
}

async function makeSocialImage(root: string, gamesRoot?: string): Promise<string | undefined> {
  try {
    const bytes = await linkPicture(root, await readFile(join(root, 'media', 'thumbnail.png')), gamesRoot);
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
  const { social: path, socialVersion } = (!pending && images?.['media/thumbnail.png']) || {};
  return socialVersion === LINK_PICTURE_VERSION &&
    typeof path === 'string' &&
    /^(?:\/a\/|media\/ogm-variants\/)[a-f0-9]{64}\.(?:jpg|png)$/u.test(path)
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
