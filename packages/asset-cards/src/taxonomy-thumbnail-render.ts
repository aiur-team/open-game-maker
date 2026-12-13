import { readFile, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import sharp, { type Sharp } from 'sharp';

import { AtlasArrayReader, atlasExtractedRoot } from './atlas.js';
import type { TaxonomyThumbnailCandidate } from './taxonomy-thumbnail-selection.js';
import { thumbnailFile, thumbnailHash } from './taxonomy-thumbnail-store.js';
import { isWaveformPeaks, waveformCacheKey } from './waveform.js';

const SIZE = 512;
const CELL = 232;
const BACKGROUND = { r: 0, g: 0, b: 0, alpha: 0 };
const image = (bytes: Buffer) => sharp(bytes, { limitInputPixels: 32_000_000 });

async function readThumbnailImage(root: string, path: string): Promise<Buffer | undefined> {
  const file = await thumbnailFile(root, path);
  if (!file || file.info.size > 32 * 1024 * 1024) return;
  const bytes = await readFile(file.path);
  const { format } = await image(bytes).metadata();
  if (format && ['png', 'jpeg', 'webp', 'gif'].includes(format)) return bytes;
}

export async function renderThumbnailScene(root: string, path: string, pixel: boolean): Promise<Buffer | undefined> {
  const bytes = await readThumbnailImage(root, path);
  return bytes
    ? image(bytes)
        .rotate()
        .resize(SIZE, SIZE, { fit: 'cover', kernel: pixel ? 'nearest' : 'lanczos3' })
        .png()
        .toBuffer()
    : undefined;
}

async function waveformJson(root: string, path: string): Promise<unknown> {
  const file = await thumbnailFile(root, path);
  if (!file || file.info.size > 16_384) return;
  return JSON.parse(await readFile(file.path, 'utf8')) as unknown;
}

async function waveform(root: string, source: Extract<TaxonomyThumbnailCandidate['source'], { kind: 'waveform' }>) {
  const audio = await thumbnailFile(root, source.audioPath);
  if (!audio) return;
  const key = waveformCacheKey(audio.path, audio.info);
  const cached = await waveformJson(root, `index/waveform-peaks-v1/${key}.json`).catch(() => undefined);
  const record = (
    source.intake && !isWaveformPeaks(cached)
      ? await waveformJson(root, source.intake.path).catch(() => undefined)
      : undefined
  ) as
    | {
        sourceHash?: unknown;
        size?: unknown;
        mtimeMs?: unknown;
        ctimeMs?: unknown;
        peaks?: unknown;
      }
    | undefined;
  const peaks = isWaveformPeaks(cached)
    ? cached
    : record &&
        record.sourceHash === source.intake?.sourceHash &&
        record.size === audio.info.size &&
        record.mtimeMs === audio.info.mtimeMs &&
        record.ctimeMs === audio.info.ctimeMs &&
        isWaveformPeaks(record.peaks)
      ? record.peaks
      : undefined;
  if (!peaks?.length) return;
  const bars = peaks.map((peak, index) => `M${16 + index * 2.4} ${256 - 192 * peak}v${384 * peak}`).join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" rx="24" fill="#252839"/><path d="${bars}" fill="none" stroke="#e0ddff" stroke-width="2" stroke-linecap="round"/></svg>`;
  return sharp(Buffer.from(svg));
}

async function fromPreview(
  root: string,
  source: Extract<TaxonomyThumbnailCandidate['source'], { kind: 'file' }>,
): Promise<Sharp | undefined> {
  if (source.restrictedOriginal) {
    const [file, original] = await Promise.all([
      thumbnailFile(root, source.path),
      thumbnailFile(root, source.restrictedOriginal),
    ]);
    if (!file || !original || (file.info.dev === original.info.dev && file.info.ino === original.info.ino)) return;
  }
  const bytes = await readThumbnailImage(root, source.path);
  if (!bytes) return;
  const tile = image(bytes);
  if (!source.crop) return tile.rotate();
  const { width, height } = await tile.metadata();
  const crop = source.crop;
  if (!width || !height) return;
  // Intake can resize a sheet. Model renders and cropped thumbs have a different aspect ratio.
  if (Math.abs(width - (height * crop.sheetWidth) / crop.sheetHeight) > 1) return tile.rotate();
  const left = Math.round((crop.left * width) / crop.sheetWidth);
  const top = Math.round((crop.top * height) / crop.sheetHeight);
  const right = Math.round(((crop.left + crop.width) * width) / crop.sheetWidth);
  const bottom = Math.round(((crop.top + crop.height) * height) / crop.sheetHeight);
  if (right > width || bottom > height || left >= right || top >= bottom) return;
  return tile.extract({ left, top, width: right - left, height: bottom - top });
}

/** Reuse bounded atlas/palette reads and the same rendered cells across related nodes. */
export function taxonomyThumbnailTiles(root: string) {
  type Source = TaxonomyThumbnailCandidate['source'];
  type Tile = { cell: Buffer; hash: string };
  let atlas: Promise<AtlasArrayReader | undefined> | undefined;
  const tiles = new Map<Source, Promise<Tile | undefined>>();
  const unavailable = new WeakSet<Source>();
  const openAtlas = async () => {
    const directory = atlasExtractedRoot(root);
    if ((await realpath(directory)) !== directory) return;
    const path = relative(root, directory);
    if (
      !(await thumbnailFile(root, join(path, 'tokens.npy'))) ||
      !(await thumbnailFile(root, join(path, 'palette.npy')))
    )
      return;
    return new AtlasArrayReader(directory);
  };
  const render = async (source: Source, pixelArt: boolean) => {
    let tile: Sharp | undefined;
    if (source.kind === 'atlas') {
      const reader = await (atlas ??= openAtlas());
      if (reader) tile = sharp(reader.readRgba(source.row), { raw: { width: 16, height: 16, channels: 4 } });
    } else if (source.kind === 'waveform') tile = await waveform(root, source);
    else tile = await fromPreview(root, source);
    return tile
      ?.resize(CELL, CELL, { fit: 'contain', background: BACKGROUND, kernel: pixelArt ? 'nearest' : 'lanczos3' })
      .png()
      .toBuffer();
  };
  const cachedTile = (source: Source, pixelArt: boolean) => {
    const existing = tiles.get(source);
    if (existing) return existing;
    if (tiles.size >= 64) tiles.delete(tiles.keys().next().value!);
    const next = render(source, pixelArt)
      .catch(() => undefined)
      .then((cell) => {
        if (cell) return { cell, hash: thumbnailHash(cell) };
        unavailable.add(source);
      });
    tiles.set(source, next);
    return next;
  };
  return {
    async get(candidate: TaxonomyThumbnailCandidate, used: ReadonlySet<string>) {
      for (const source of [candidate.source, ...(candidate.alternates ?? [])]) {
        if (unavailable.has(source)) continue;
        const tile = await cachedTile(source, candidate.pixelArt);
        if (tile && !used.has(tile.hash)) return tile;
      }
    },
    async close() {
      (await atlas?.catch(() => undefined))?.close();
    },
  };
}

export function renderThumbnailGrid(tiles: readonly Buffer[]): Promise<Buffer> {
  return sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: BACKGROUND } })
    .composite(
      tiles.map((input, index) => ({
        input,
        left: 16 + (index % 2) * (CELL + 16),
        top: 16 + Math.floor(index / 2) * (CELL + 16),
      })),
    )
    .png()
    .toBuffer();
}

export async function encodeTaxonomyThumbnail(bytes: Buffer, pixel: boolean): Promise<[Buffer, Buffer]> {
  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:ogm="urn:ogm:catalogue" ogm:restriction="${PRIVATE_CATALOGUE_TILE_MARKER}"/></rdf:RDF></x:xmpmeta>`;
  const output = (size: number) =>
    image(bytes)
      .rotate()
      .resize(size, size, { fit: 'cover', kernel: pixel ? 'nearest' : 'lanczos3' })
      .withXmp(xmp)
      .webp(pixel ? { lossless: true } : { quality: 80 })
      .toBuffer();
  return Promise.all([output(256), output(SIZE)]);
}
