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
import { defaultProcessing, LOGO_OPTION_COUNT } from '@ogm/contracts';
import sharp from 'sharp';
import { z } from 'zod';
import { HttpError } from '../app/errors.js';
import { safeMediaFile } from '../catalog/media.js';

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
  z.object({ ok: z.literal(true), model: z.literal('codex-cli'), cost_usd: z.literal(0) }),
  z.object({ ok: z.literal(false), error: z.string().optional() }),
]);

export type LogoFailureReason =
  | 'not_configured'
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
  | { state: 'pending' }
  | { state: 'failed'; reason: LogoFailureReason }
  | { state: 'ready'; images: Buffer[]; source: string };
type LogoReferences = { paths: string[]; cards: CardSource[] };
type LogoDirection = { look?: string; vibe?: string; messages?: string[] };

export function logoLookDirection(lookId: string): string | undefined {
  for (const family of loadFamilies()) {
    if (family.id === lookId && family.creation_choice) return `${family.label}, ${family.fidelity}`;
    const set = family.sets.find(({ id }) => id === lookId);
    if (set) return [set.label, ...Object.values(set.traits)].join(', ');
  }
  return undefined;
}

function allowsRemoteProcessing(card: ResolvedCard): boolean {
  return card.rights?.processing !== 'local-only' && defaultProcessing(card.resolved.license, card.status) === 'any';
}

/** Use thumbnails with style-reference rights and permission for hosted processing. */
export async function logoLookReferences(assetsRoot: string, lookId: string): Promise<LogoReferences> {
  const families = loadFamilies();
  const set = families.flatMap(({ sets }) => sets).find(({ id }) => id === lookId);
  const family = families.find(({ id, creation_choice }) => id === lookId && creation_choice);
  const packs = set?.packs.map(({ id }) => id) ?? (family ? packsOfFamily(family) : []);
  if (packs.length === 0) return { paths: [], cards: [] };
  const root = await realpath(join(assetsRoot, 'packs')).catch(() => undefined);
  if (!root) return { paths: [], cards: [] };
  const references = new Set<string>();
  const referenceCards = new Map<string, CardSource>();
  for (let start = 0; start < packs.length; start += packBatchSize) {
    const sources = new Map<ResolvedCard, CardSource>();
    const index = await buildPackIndex(assetsRoot, packs.slice(start, start + packBatchSize), {
      sources,
    }).catch(() => undefined);
    if (!index) continue;
    const { cards, collections } = index;
    for (const card of [...Object.values(collections), ...cards.filter(({ card_type }) => card_type === 'asset')]) {
      if (!card.resolved.rights.uses.includes('style-reference')) continue;
      const collection = card.collection ? collections[card.collection] : undefined;
      if (
        !allowsRemoteProcessing(card) ||
        card.status === 'rejected' ||
        (collection && (!allowsRemoteProcessing(collection) || collection.status === 'rejected'))
      )
        continue;
      const thumb = card.previews?.thumb;
      const pack = packOf(card.id);
      if (!pack || typeof thumb !== 'string' || !thumb.startsWith(`packs/${pack}/`)) continue;
      const cardSource = sources.get(card);
      const collectionSource = collection ? sources.get(collection) : cardSource;
      if (!cardSource?.path.startsWith('packs/') || !collectionSource?.path.startsWith('packs/')) continue;
      const file = await safeMediaFile(root, thumb.slice(6));
      if (
        file &&
        !references.has(file.path) &&
        file.path.startsWith(join(root, pack) + sep) &&
        file.bytes <= maxBytes &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)
      ) {
        references.add(file.path);
        referenceCards.set(cardSource.path, cardSource);
        referenceCards.set(collectionSource.path, collectionSource);
      }
      if (references.size === maxReferences) break;
    }
    if (references.size >= minReferences) break;
  }
  return { paths: [...references], cards: [...referenceCards.values()] };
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
export async function enqueueLogoSheet(
  workspace: string,
  request: {
    id: string;
    title: string;
    direction: LogoDirection;
    references: LogoReferences;
    upload?: Buffer;
    expiresAt: number;
  },
): Promise<void> {
  const directory = join(workspace, inbox, 'requests');
  const uploads = join(workspace, inbox, 'uploads');
  const privateDirectory = { recursive: true, mode: 0o700 };
  await Promise.all([directory, join(workspace, inbox, 'done'), uploads].map((path) => mkdir(path, privateDirectory)));
  // The broker accepts this one workspace file beside pack art, and deletes it after the render.
  const upload = request.upload && join(await realpath(uploads), `${request.id}.png`);
  if (upload) await writeFile(upload, request.upload!, { mode: 0o600 });
  const path = join(directory, request.id);
  try {
    await writeFile(
      `${path}.tmp`,
      JSON.stringify({
        id: request.id,
        kind: 'new-game-logo',
        title: request.title,
        direction: request.direction,
        expiresAt: request.expiresAt,
        refs: upload ? [upload, ...request.references.paths.slice(0, maxReferences - 1)] : request.references.paths,
        referenceCards: request.references.cards,
        out: output,
        aspect: '3:2',
      }),
      { mode: 0o600 },
    );
    await rename(`${path}.tmp`, `${path}.json`);
  } catch (error) {
    // An unqueued request leaves nothing behind for the broker to find.
    await Promise.all([upload, `${path}.tmp`].map((file) => file && rm(file, { force: true })));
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
): Promise<{ state: 'pending' } | { state: 'ready' } | { state: 'failed'; reason: LogoFailureReason }> {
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
    return { state: 'ready' };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && retryableReadErrors.has(code)) return { state: 'pending' };
    return { state: 'failed', reason: error instanceof SyntaxError ? 'invalid_response' : 'service_unavailable' };
  }
}

export async function readLogoSheet(workspace: string, id: string): Promise<LogoBrokerResult> {
  const receipt = await readLogoReceipt(workspace, id);
  if (receipt.state !== 'ready') return receipt;
  try {
    const imagePath = join(workspace, output, `${id}.png`);
    const info = await stat(imagePath);
    if (!info.isFile() || info.size > maxBytes) return { state: 'failed', reason: 'invalid_image' };
    const image = sharp(await readFile(imagePath), { limitInputPixels: 4_194_304 });
    const { width, height, format, hasAlpha } = await image.metadata();
    if (format !== 'png' || !hasAlpha || width < 128 || height < 128)
      return { state: 'failed', reason: 'invalid_image' };
    if (width % logoOptionCount !== 0) return { state: 'failed', reason: 'invalid_image' };
    const cellWidth = width / logoOptionCount;
    const cellHeight = height;
    const cells = await Promise.all(
      Array.from({ length: logoOptionCount }, (_, index) =>
        image
          .clone()
          .extract({
            left: index * cellWidth,
            top: 0,
            width: cellWidth,
            height: cellHeight,
          })
          .png()
          .toBuffer(),
      ),
    );
    const padding = 12;
    const images = await Promise.all(
      cells.map(async (cell) => {
        const crop = sharp(cell);
        const alpha = (await crop.stats()).channels[3];
        // A stray pixel from a neighboring cell should not turn a missing logo into a selectable tile.
        if (!alpha || alpha.min > 12 || alpha.max < 32 || alpha.mean < 255 * 0.005) return null;
        const { data, info } = await crop
          .trim({ background: '#00000000', threshold: 1 })
          .extend({ top: padding, bottom: padding, left: padding, right: padding, background: '#00000000' })
          .png()
          .toBuffer({ resolveWithObject: true });
        // If artwork reaches the edge, the cell may contain only part of a logo.
        const left = -(info.trimOffsetLeft ?? 0);
        const top = -(info.trimOffsetTop ?? 0);
        const right = left + info.width - padding * 2;
        const bottom = top + info.height - padding * 2;
        return left > 0 && top > 0 && right < cellWidth && bottom < cellHeight ? data : null;
      }),
    );
    if (images.some((image) => image === null)) return { state: 'failed', reason: 'invalid_image' };
    return { state: 'ready', images: images.filter((image) => image !== null), source: 'mock-broker/codex-cli' };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && retryableReadErrors.has(code)) return { state: 'pending' };
    return { state: 'failed', reason: code ? 'service_unavailable' : 'invalid_image' };
  }
}
