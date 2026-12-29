/**
 * Moving previews for the effect sheets in the catalogue's VFX category:
 *   node packages/asset-cards/scripts/build-vfx-previews.mjs <assets-local> <pack>... [--write]
 * Prints how many cards of each pack move. --write also saves the previews and names them on the cards; rebuild the
 * card index afterwards. A card that already has a thumb keeps it unless a run of this script made it.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';

import sharp from 'sharp';

import { vfxGroup } from '../dist/vfx.js';

const TOOL = 'ogm-vfx-previews@1';
const SIZE = 192;
const MAX_FRAMES = 32;
/** Sheets whose frames are only described by their pack: one colour a row, square cells. */
const CELLS = { 'bdragon1727-1050-rpg-effects-free': 64 };

/** Frames of a card as file, optional crop and milliseconds; nothing when it holds one picture. */
export async function framesOf(card, pack, extracted) {
  const primary = card.source.files.find(({ role }) => role === 'primary') ?? card.source.files[0];
  const sheet = join(extracted, primary.path);
  const manifest = join(dirname(sheet), 'manifest.json');
  if (existsSync(manifest)) {
    const { frames = [] } = JSON.parse(await readFile(manifest, 'utf8'));
    return frames.map(({ sheet: at, duration }) => ({
      file: sheet,
      crop: { left: at.x, top: at.y, width: at.width, height: at.height },
      ms: duration.numerator_ms / duration.denominator,
    }));
  }
  const animation = card.sprite?.animations?.[0];
  const ms = 1000 / (animation?.fps ?? 15);
  if (animation?.files) return animation.files.map((path) => ({ file: join(extracted, path), ms }));
  if (animation?.sheets) {
    const { path, frame_w: width, frame_h: height, cols } = animation.sheets[0];
    return animation.frames.map((frame) => ({
      file: join(extracted, path),
      crop: { left: (frame % cols) * width, top: Math.floor(frame / cols) * height, width, height },
      ms,
    }));
  }
  const numbered = card.source.files.filter(({ path }) => /frame\d+\.png$/.test(path)).map(({ path }) => path);
  if (numbered.length) return numbered.sort().map((path) => ({ file: join(extracted, path), ms }));
  const cell = CELLS[pack];
  if (!cell) return [];
  const { width } = await sharp(sheet).metadata();
  return Array.from({ length: Math.floor(width / cell) }, (_, index) => ({
    file: sheet,
    crop: { left: index * cell, top: 0, width: cell, height: cell },
    ms,
  }));
}

/** An animated WebP of at most 32 frames, small pixel art enlarged in whole steps. */
export async function movingPreview(frames) {
  const step = Math.ceil(frames.length / MAX_FRAMES);
  const kept = frames.filter((_, index) => index % step === 0);
  const images = [];
  for (const { file, crop } of kept) {
    const image = sharp(file).ensureAlpha();
    if (crop) image.extract(crop);
    const { width, height } = crop ?? (await sharp(file).metadata());
    const scale = SIZE / Math.max(width, height);
    const by = scale >= 1 ? Math.floor(scale) : scale;
    const kernel = scale >= 1 ? 'nearest' : 'lanczos3';
    const size = [Math.round(width * by), Math.round(height * by)];
    images.push(
      await image
        .resize(...size, { kernel })
        .png()
        .toBuffer(),
    );
  }
  return sharp(images, { join: { animated: true } })
    .webp({ loop: 0, delay: kept.map(({ ms }) => Math.round(ms * step)), lossless: true, effort: 4 })
    .toBuffer();
}

async function save(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temporary, data, { flag: 'wx' });
  await rename(temporary, path);
}

async function buildPack(root, pack, write) {
  const base = join(root, 'packs', pack);
  const { current } = JSON.parse(await readFile(join(base, 'pack.json'), 'utf8'));
  const extracted = await realpath(join(base, current, 'extracted'));
  let moving = 0;
  for (const entry of await readdir(join(base, 'cards'), { recursive: true })) {
    if (!entry.endsWith('.card.json')) continue;
    const path = join(base, 'cards', entry);
    const card = JSON.parse(await readFile(path, 'utf8'));
    const title = card.title ?? '';
    if (!vfxGroup({ id: card.id, title, kind: card.kind, pack: { id: pack } })) continue;
    if (card.previews?.thumb && card.provenance?.['previews.thumb']?.tool !== TOOL) continue;
    const frames = await framesOf(card, pack, extracted);
    if (frames.length < 2) continue;
    if (frames.some(({ file }) => relative(extracted, file).startsWith('..')))
      throw new Error(`frame outside the pack: ${card.id}`);
    moving++;
    if (!write) continue;
    const bytes = await movingPreview(frames);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const thumb = `private/previews/${digest.slice(0, 2)}/${digest.slice(0, 16)}-vfx.webp`;
    if (!existsSync(join(root, thumb))) await save(join(root, thumb), bytes);
    card.previews = { ...card.previews, thumb };
    card.provenance = { ...card.provenance, 'previews.thumb': { by: 'code', tool: TOOL, at: new Date().toISOString() } };
    await save(path, `${JSON.stringify(card, null, 2)}\n`);
  }
  return moving;
}

if (process.argv[1] === import.meta.filename) {
  const write = process.argv.includes('--write');
  const [root, ...packs] = process.argv.slice(2).filter((value) => value !== '--write');
  for (const pack of packs) process.stdout.write(`${pack}: ${await buildPack(await realpath(resolve(root)), pack, write)}\n`);
}
