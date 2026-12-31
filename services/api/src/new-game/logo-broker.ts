import { access, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

import {
  buildPackIndex,
  loadFamilies,
  packOf,
  packsOfFamily,
  type CardSource,
  type ResolvedCard,
} from '@ogm/asset-cards';
import { canonicalStyleFamily, defaultProcessing, LOGO_OPTION_COUNT } from '@ogm/contracts';
import sharp from 'sharp';
import { z } from 'zod';
import { HttpError } from '../app/errors.js';
import { safeMediaFile } from '../catalog/media.js';
import { logoProvenance, type LogoProvenance } from './logo-provenance.js';

const inbox = '.gm-mock';
const output = `${inbox}/new-game-logos`;
const maxBytes = 16 * 1024 * 1024;
const packBatchSize = 4;
const minReferences = 2;
const maxReferences = 4;
const retryableReadErrors = new Set([
  'EAGAIN',
  'EBUSY',
  'EINTR',
  'EIO',
  'EMFILE',
  'ENFILE',
  'ENOENT',
  'ESTALE',
  'ETIMEDOUT',
]);
export const logoOptionCount = LOGO_OPTION_COUNT;
const resultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    model: z.literal('codex-cli'),
    cost_usd: z.literal(0),
    // Core #3218: the broker's provenance receipt for each image it wrote, by file name.
    receipts: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ ok: z.literal(false), error: z.string().optional() }),
]);

export type LogoFailureReason =
  | 'not_configured'
  | 'paused_by_admin'
  | 'service_unavailable'
  | 'hourly_limit'
  | 'daily_limit'
  | 'timed_out'
  | 'invalid_image'
  | 'storage_unavailable'
  | 'not_queued'
  | 'not_completed'
  | 'invalid_response'
  | 'generation_failed';
export type LogoBrokerResult =
  | { state: 'pending' | 'ready'; images: Buffer[]; provenance: LogoProvenance[]; source: string }
  | { state: 'failed'; reason: LogoFailureReason };
type LogoReferences = { paths: string[]; cards: CardSource[] };
type LogoDirection = { look?: string; vibe?: string; messages?: string[]; [choice: string]: unknown };

export function logoLookDirection(lookId: string): string | undefined {
  for (const family of loadFamilies()) {
    if (family.id === canonicalStyleFamily(lookId) && family.creation_choice)
      return `${family.label}, ${family.fidelity}`;
    const set = family.sets.find(({ id }) => id === lookId);
    if (set) return [set.label, ...Object.values(set.traits)].join(', ');
  }
  return undefined;
}

function allowsRemoteProcessing(card: ResolvedCard): boolean {
  return card.rights?.processing !== 'local-only' && defaultProcessing(card.resolved.license, card.status) === 'any';
}

type PackIndex = Awaited<ReturnType<typeof buildPackIndex>>;

/** A card's thumbnail when its rights allow style-reference and hosted processing (the broker checks again). */
async function referenceFile(
  root: string,
  index: PackIndex,
  card: ResolvedCard,
  sources: Map<ResolvedCard, CardSource>,
) {
  if (!card.resolved.rights.uses.includes('style-reference')) return undefined;
  const collection = card.collection ? index.collections[card.collection] : undefined;
  if (
    !allowsRemoteProcessing(card) ||
    card.status === 'rejected' ||
    (collection && (!allowsRemoteProcessing(collection) || collection.status === 'rejected'))
  )
    return undefined;
  const thumb = card.previews?.thumb;
  const pack = packOf(card.id);
  if (!pack || typeof thumb !== 'string' || !thumb.startsWith(`packs/${pack}/`)) return undefined;
  const cardSource = sources.get(card);
  const collectionSource = collection ? sources.get(collection) : cardSource;
  if (!cardSource?.path.startsWith('packs/') || !collectionSource?.path.startsWith('packs/')) return undefined;
  const file = await safeMediaFile(root, thumb.slice(6));
  if (
    file &&
    file.path.startsWith(join(root, pack) + sep) &&
    file.bytes <= maxBytes &&
    ['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)
  )
    return { path: file.path, cards: [cardSource, collectionSource] };
  return undefined;
}

async function packReferences(
  assetsRoot: string,
  packs: string[],
  pick: (index: PackIndex) => ResolvedCard[],
  enough: number,
): Promise<LogoReferences> {
  const root = await realpath(join(assetsRoot, 'packs')).catch(() => undefined);
  if (!root || packs.length === 0) return { paths: [], cards: [] };
  const references = new Set<string>();
  const referenceCards = new Map<string, CardSource>();
  for (let start = 0; start < packs.length; start += packBatchSize) {
    const sources = new Map<ResolvedCard, CardSource>();
    const index = await buildPackIndex(assetsRoot, packs.slice(start, start + packBatchSize), {
      sources,
    }).catch(() => undefined);
    if (!index) continue;
    for (const card of pick(index)) {
      const reference = await referenceFile(root, index, card, sources);
      if (reference && !references.has(reference.path)) {
        references.add(reference.path);
        for (const source of reference.cards) referenceCards.set(source.path, source);
      }
      if (references.size === maxReferences) break;
    }
    if (references.size >= enough) break;
  }
  return { paths: [...references], cards: [...referenceCards.values()] };
}

/** Use thumbnails with style-reference rights and permission for hosted processing. */
export async function logoLookReferences(assetsRoot: string, lookId: string): Promise<LogoReferences> {
  const families = loadFamilies();
  const set = families.flatMap(({ sets }) => sets).find(({ id }) => id === lookId);
  const family = families.find(({ id, creation_choice }) => id === canonicalStyleFamily(lookId) && creation_choice);
  const packs = set?.packs.map(({ id }) => id) ?? (family ? packsOfFamily(family) : []);
  return packReferences(
    assetsRoot,
    packs,
    ({ cards, collections }) => [
      ...Object.values(collections),
      ...cards.filter(({ card_type }) => card_type === 'asset'),
    ],
    minReferences,
  );
}

/**
 * Kevin, 2026-12-20: the prompt carries "pictures of the chosen catalogue assets"; a pack picture goes only when the
 * pack's rights include style-reference, and the others are described in words.
 */
export async function logoAssetReferences(assetsRoot: string, assetIds: string[]): Promise<LogoReferences> {
  const wanted = new Set(assetIds);
  const packs = [...new Set(assetIds.map((id) => packOf(id)).filter((pack) => !!pack))] as string[];
  return packReferences(assetsRoot, packs, ({ cards }) => cards.filter(({ id }) => wanted.has(id)), maxReferences);
}

/** Re-encode the creator's image as a bounded PNG without metadata before it leaves the API. */
export async function logoUploadPng(data: string): Promise<Buffer> {
  try {
    return await sharp(Buffer.from(data, 'base64'), { limitInputPixels: 50_000_000 })
      .rotate()
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    throw new HttpError(400, 'invalid_logo_image');
  }
}

/** The broker calls the existing signed-in image generator, with its paid comparison disabled. */
export async function enqueueLogoRequest(
  workspace: string,
  request: {
    id: string;
    title: string;
    direction: LogoDirection;
    references: LogoReferences;
    upload?: Buffer;
    /** The current image this message edits. */
    base?: Buffer;
    /** A background request: an opaque plate with a calm middle, drawn to sit under this logo; `portrait` is its tall variant. */
    plate?: { logo?: Buffer; calm?: boolean; portrait?: boolean };
    expiresAt: number;
  },
): Promise<void> {
  const directory = join(workspace, inbox, 'requests');
  const uploads = join(workspace, inbox, 'uploads');
  const privateDirectory = { recursive: true, mode: 0o700 };
  await Promise.all([directory, join(workspace, inbox, 'done'), uploads].map((path) => mkdir(path, privateDirectory)));
  // The broker accepts these workspace files beside pack art, and deletes them after the render.
  const dir = await realpath(uploads);
  const own = [
    request.base && { file: join(dir, `${request.id}-base.png`), data: request.base },
    request.upload && { file: join(dir, `${request.id}.png`), data: request.upload },
    request.plate?.logo && { file: join(dir, `${request.id}-logo.png`), data: request.plate.logo },
  ].filter((entry) => !!entry);
  const path = join(directory, request.id);
  try {
    for (const { file, data } of own) await writeFile(file, data, { mode: 0o600 });
    await writeFile(
      `${path}.tmp`,
      JSON.stringify({
        id: request.id,
        kind: 'new-game-logo',
        title: request.title,
        direction: request.direction,
        // The first reference is then the image to edit.
        ...(request.base ? { edit: true } : {}),
        ...(request.plate
          ? {
              plate: true,
              ...(request.plate.calm ? { calm: true } : {}),
              ...(request.plate.portrait ? { portrait: true } : {}),
            }
          : {}),
        // Kevin, 2026-12-20: "Low" effort for New Game images, set per request; the broker default stays.
        effort: 'low',
        expiresAt: request.expiresAt,
        refs: [...own.map(({ file }) => file), ...request.references.paths].slice(0, maxReferences),
        referenceCards: request.references.cards,
        out: output,
        aspect: request.plate?.portrait ? '2:3' : request.plate ? '3:2' : '1:1',
      }),
      { mode: 0o600 },
    );
    await rename(`${path}.tmp`, `${path}.json`);
  } catch (error) {
    // An unqueued request leaves nothing behind for the broker to find.
    await Promise.all([...own.map(({ file }) => file), `${path}.tmp`].map((file) => rm(file, { force: true })));
    throw error;
  }
}

export async function logoSubmissionExists(workspace: string, id: string): Promise<boolean> {
  const queued = join(workspace, inbox, 'requests', `${id}.json`);
  const receipt = join(workspace, inbox, 'done', `${id}.json`);
  const stages = [queued, `${queued}.taken`, receipt];
  // Follow the claim and publication order twice in case a broker restart requeues the claim.
  for (const path of [...stages, ...stages]) {
    try {
      await access(path);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true;
    }
  }
  return false;
}

export async function readLogoReceipt(
  workspace: string,
  id: string,
): Promise<
  { state: 'pending' } | { state: 'ready'; receipts?: unknown } | { state: 'failed'; reason: LogoFailureReason }
> {
  try {
    const path = join(workspace, inbox, 'done', `${id}.json`);
    const result = resultSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    if (!result.success) return { state: 'failed', reason: 'invalid_response' };
    if (!result.data.ok) {
      const error = result.data.error ?? '';
      const reason = /^daily mock cap reached \(\d+\); ask the Executor$/u.test(error)
        ? 'daily_limit'
        : error === 'queued logo request expired'
          ? 'timed_out'
          : error === 'logo generation needs a Codex subscription session'
            ? 'service_unavailable'
            : 'generation_failed';
      return { state: 'failed', reason };
    }
    return { state: 'ready', receipts: result.data.receipts };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && retryableReadErrors.has(code)) return { state: 'pending' };
    return { state: 'failed', reason: error instanceof SyntaxError ? 'invalid_response' : 'service_unavailable' };
  }
}

// Each option is its own image, `<id>-<index>.png`, published as the broker finishes it (core #3049).
async function readOptionFile(path: string): Promise<Buffer | null> {
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!info.isFile() || info.size > maxBytes) return null;
  return readFile(path);
}

async function readLogoImage(bytes: Buffer): Promise<Buffer | null> {
  const image = sharp(bytes, { limitInputPixels: 4_194_304 });
  const { width, height, format, hasAlpha } = await image.metadata();
  if (format !== 'png' || !hasAlpha || width < 128 || height < 128) return null;
  const alpha = (await image.stats()).channels[3];
  // A blank or speckled image should not become a selectable tile.
  if (!alpha || alpha.min > 12 || alpha.max < 32 || alpha.mean < 255 * 0.005) return null;
  const padding = 12;
  const { data, info: trimmed } = await image
    .trim({ background: '#00000000', threshold: 1 })
    .extend({ top: padding, bottom: padding, left: padding, right: padding, background: '#00000000' })
    .png()
    .toBuffer({ resolveWithObject: true });
  // Artwork that reaches the edge may be only part of a logo.
  const left = -(trimmed.trimOffsetLeft ?? 0);
  const top = -(trimmed.trimOffsetTop ?? 0);
  const right = left + trimmed.width - padding * 2;
  const bottom = top + trimmed.height - padding * 2;
  return left > 0 && top > 0 && right < width && bottom < height ? data : null;
}

/** A background plate: an opaque 3:2 image (2:3 for the tall variant) large enough to crop to every viewport around its middle. */
async function readPlateImage(bytes: Buffer, portrait = false): Promise<Buffer | null> {
  const image = sharp(bytes, { limitInputPixels: 4_194_304 });
  const { width = 0, height = 0, format } = await image.metadata();
  const [long, short, ratio] = portrait ? [height, width, height / width] : [width, height, width / height];
  if (format !== 'png' || long < 1024 || short < 640 || ratio < 1.3 || ratio > 1.7) return null;
  return image.flatten({ background: '#000000' }).png().toBuffer();
}

const source = 'mock-broker/codex-cli';

export async function readLogoOptions(
  workspace: string,
  id: string,
  plate: false | 'landscape' | 'portrait' = false,
): Promise<LogoBrokerResult> {
  const receipt = await readLogoReceipt(workspace, id);
  if (receipt.state === 'failed') return receipt;
  try {
    const images: Buffer[] = [];
    const provenance: LogoProvenance[] = [];
    const receipts = receipt.state === 'ready' ? receipt.receipts : undefined;
    for (let index = 0; index < logoOptionCount; index++) {
      const name = `${id}-${index}.png`;
      const generated = await readOptionFile(join(workspace, output, name));
      const image =
        generated &&
        (await (plate ? readPlateImage(generated, plate === 'portrait') : readLogoImage(generated)).catch(() => null));
      if (!generated || !image) continue;
      images.push(image);
      provenance.push(logoProvenance(receipts, name, generated, image, !!plate));
    }
    if (receipt.state === 'ready' && !images.length) return { state: 'failed', reason: 'invalid_image' };
    return { state: receipt.state, images, provenance, source };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && retryableReadErrors.has(code)) return { state: 'pending', images: [], provenance: [], source };
    return { state: 'failed', reason: code ? 'service_unavailable' : 'invalid_image' };
  }
}
