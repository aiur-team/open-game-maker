import { readdir, readFile, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import sharp from 'sharp';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';

const READABLE = /\.(?:png|jpe?g|webp|tiff?|tga)$/i;
const MAX_SIZE = 1024;
/** A picture nobody can find: white leaves the material's own colour, where a failed load would draw black. */
const WHITE = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#fff' } })
  .png()
  .toBuffer();

/**
 * Some makers paint most of a pack from one palette picture. Its exports name a working copy of that palette
 * (PolygonVikings2_Texture_01 for PolygonVikingRealm_Texture_01_A) or no picture at all.
 */
const PALETTE = /^(?:polygon(?!.*building)[a-z0-9_]+_texture_01(?:_a)?|generic_01_a|simpleitems|simpleicons_texture)$/;
const PALETTE_COPY = /^[a-z0-9]+(?:_\d)?_texture_\d/;

const stem = (path) => basename(path, extname(path)).toLowerCase();

function sharedFolders(left, right) {
  const [a, b] = [left.split(sep), right.split(sep)];
  let depth = 0;
  while (depth < a.length && a[depth] === b[depth]) depth++;
  return depth;
}

const nearest = (paths, wanted) =>
  [...paths].sort(
    (a, b) => sharedFolders(b, wanted) - sharedFolders(a, wanted) || a.length - b.length || (a < b ? -1 : 1),
  )[0];

/** The palette nearest to the model, or none when two fit equally well: wrong colours are worse than plain clay. */
function palette(pictures, name, wanted) {
  const generic = (path) => stem(path).startsWith('generic') === name.includes('generic');
  const rank = (path) => sharedFolders(path, wanted) * 2 + Number(generic(path));
  const all = [...pictures.keys()].filter((key) => PALETTE.test(key)).flatMap((key) => pictures.get(key));
  const best = all.filter((path) => all.every((other) => rank(other) <= rank(path)));
  return best.length === 1 ? best[0] : undefined;
}

/** Every readable picture in a pack version by name, and the pictures its matmap.json gives to materials. */
async function packPictures(extracted) {
  const pictures = new Map();
  for (const entry of await readdir(extracted, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !READABLE.test(entry.name)) continue;
    const name = stem(entry.name);
    pictures.set(name, [...(pictures.get(name) ?? []), join(entry.parentPath, entry.name)]);
  }
  const matmap = JSON.parse(await readFile(join(extracted, 'matmap.json'), 'utf8').catch(() => '{}'));
  const bound = new Map(Object.entries(matmap).map(([material, path]) => [material, resolve(extracted, path)]));
  return { pictures, bound };
}

/** Alpha often carries gloss or a mask. Keep it only when it cuts a shape out: almost every pixel is fully on or off. */
function isCutOut({ data, info }) {
  const pixels = info.width * info.height;
  let off = 0;
  let on = 0;
  for (let at = 3; at < data.length; at += 4) {
    if (data[at] < 16) off++;
    else if (data[at] > 239) on++;
  }
  return off > 0 && on > pixels * 0.02 && off + on > pixels * 0.8;
}

async function open(path) {
  if (!/\.tga$/i.test(path)) return sharp(path, { limitInputPixels: false });
  const { buffer, byteOffset, byteLength } = await readFile(path);
  const { data, width, height } = new TGALoader().parse(buffer.slice(byteOffset, byteOffset + byteLength));
  return sharp(data, { raw: { width, height, channels: 4 } });
}

async function shrink(path) {
  const image = (await open(path))
    .resize(MAX_SIZE, MAX_SIZE, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .ensureAlpha();
  const raw = await image.raw().toBuffer({ resolveWithObject: true });
  const { width, height } = raw.info;
  const result = sharp(raw.data, { raw: { width, height, channels: 4 } });
  return (isCutOut(raw) ? result : result.removeAlpha()).png({ compressionLevel: 1 }).toBuffer();
}

/**
 * Finds the pictures that vendor FBX and OBJ files ask for. Those names are paths on the artist's machine, often to a
 * .psd that was never shipped, so look for the same name anywhere in the pack version and take the nearest one.
 * With a `material`, the request is a folder: find the picture that belongs to that material, by the pack's matmap.json
 * or, unless the file `named` one itself, by the pack's palette.
 */
export function modelTextures(root) {
  const packs = new Map();
  const shrunk = new Map();

  async function find(requested, query) {
    const wanted = resolve(root, requested);
    const folder = requested.split('/').slice(0, 4).join(sep); // packs/<id>/<version>/extracted
    const extracted = await realpath(resolve(root, folder)).catch(() => undefined);
    const part = extracted && relative(root, extracted);
    if (!part || part.startsWith('..') || isAbsolute(part)) return undefined;
    if (!packs.has(extracted)) packs.set(extracted, packPictures(extracted));
    const { pictures, bound } = await packs.get(extracted);
    if (query.has('material')) {
      const own = bound.get(
        query
          .get('material')
          .replace(/^(?:mi|m)_/i, '')
          .toLowerCase(),
      );
      if (own && pictures.get(stem(own))?.includes(own)) return own;
      return query.has('named') ? undefined : palette(pictures, '', wanted);
    }
    const name = stem(wanted);
    const same = pictures.get(name) ?? pictures.get(`${name}_a`);
    if (same) return nearest(same, wanted);
    return PALETTE_COPY.test(name) ? palette(pictures, name, wanted) : undefined;
  }

  return async function texture(requested, query) {
    const path = await find(requested, query);
    if (!path) return WHITE;
    if (!shrunk.has(path)) shrunk.set(path, shrink(path));
    return shrunk.get(path);
  };
}
