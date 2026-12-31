import { constants } from 'node:fs';
import { open, readdir, readlink, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { loadEnv } from '@ogm/config';
import type { CommandOption } from '@ogm/contracts';
import sharp from 'sharp';

import type { AppDeps } from '../app/types.js';
import { MAX_AIUR_IMAGE_BYTES, MAX_AIUR_MEDIA_BYTES } from '../commands/aiur-media.js';
import { CardFile, cardId, cardOptions, type Card } from './card.js';

// The relay's card folders on the host (`assets-local/review/pr-looks`). Unset leaves the app with no cards.
const cardsEnvSpec = { OGM_REVIEW_CARDS_DIR: { kind: 'path', required: false } } as const;
export const cardsDir = (): string | undefined => loadEnv('api', cardsEnvSpec).OGM_REVIEW_CARDS_DIR;

// Only recent rounds are live; older folders are history the relay keeps.
export const cardLimits = { maxAgeMs: 14 * 24 * 60 * 60_000, maxCards: 40, cardBytes: 256 * 1024 };
const FALLBACK = { width: 640, height: 360 };
const KINDS: Record<string, { kind: 'image' | 'video' | 'audio'; mime: string }> = {
  '.png': { kind: 'image', mime: 'image/png' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.webp': { kind: 'image', mime: 'image/webp' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.webm': { kind: 'video', mime: 'video/webm' },
  '.mov': { kind: 'video', mime: 'video/quicktime' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4' },
};

function inside(root: string, file: string): boolean {
  const part = relative(root, file);
  return part !== '' && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

// A card's paths are data from a worker: read only regular files inside the card's own folder, checking the opened
// descriptor too so a swapped symlink cannot point the read elsewhere.
async function readInside(root: string, path: string, limit: number): Promise<Buffer> {
  const resolved = await realpath(join(root, path));
  if (!inside(root, resolved)) throw new Error('card file outside its folder');
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!inside(root, await readlink(`/proc/self/fd/${handle.fd}`)) || !info.isFile() || info.size > limit)
      throw new Error('invalid card file');
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** The recent cards in `dir`, newest first. A folder without a readable, valid `card.json` is skipped. */
export async function readCards(dir: string, now = Date.now()): Promise<Card[]> {
  const root = await realpath(dir);
  const folders = (await readdir(root, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && /^[A-Za-z0-9_.-]+$/u.test(entry.name),
  );
  const dated = await Promise.all(
    folders.map(async ({ name }) => {
      try {
        return { name, at: (await stat(join(root, name, 'card.json'))).mtimeMs };
      } catch {
        return null;
      }
    }),
  );
  const recent = dated
    .filter((item): item is { name: string; at: number } => item !== null && now - item.at <= cardLimits.maxAgeMs)
    .sort((a, b) => b.at - a.at)
    .slice(0, cardLimits.maxCards);
  const cards = await Promise.all(
    recent.map(async ({ name, at }): Promise<Card | null> => {
      try {
        const folder = join(root, name);
        const bytes = await readInside(folder, 'card.json', cardLimits.cardBytes);
        const file = CardFile.safeParse(JSON.parse(bytes.toString('utf8')));
        if (!file.success || cardOptions(file.data).length < 2) return null;
        return { id: cardId(name, bytes), folder: name, openedAt: new Date(at).toISOString(), file: file.data };
      } catch {
        return null;
      }
    }),
  );
  return cards.filter((card) => card !== null);
}

type Stored = { hash: string; kind: 'image' | 'video' | 'audio'; width?: number; height?: number };
const copies = new WeakMap<AppDeps, Map<string, Promise<Stored>>>();
// One copy at a time: a clip can be large, and a page of cards must not read them all into memory at once.
const queues = new WeakMap<AppDeps, Promise<unknown>>();
// A read waits this long for a copy; one still running leaves its option without media until a later read.
export const cardMediaTiming = { inboxWaitMs: 3_000, retryAfterMs: 5 * 60_000 };

function queued<T>(deps: AppDeps, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(deps) ?? Promise.resolve()).then(run, run);
  queues.set(
    deps,
    next.catch(() => undefined),
  );
  return next;
}

async function withinWait<T>(pending: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), cardMediaTiming.inboxWaitMs);
  });
  try {
    return await Promise.race([pending, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function copy(deps: AppDeps, folder: string, path: string): Promise<Stored> {
  const type = KINDS[extname(path).toLowerCase()];
  if (!type) throw new Error('unsupported card media');
  const bytes = await readInside(folder, path, type.kind === 'image' ? MAX_AIUR_IMAGE_BYTES : MAX_AIUR_MEDIA_BYTES);
  const meta = type.kind === 'image' ? await sharp(bytes).metadata() : undefined;
  const ref = await deps.blobStore.put(bytes, type.mime);
  return { hash: ref.hash, kind: type.kind, width: meta?.width, height: meta?.height };
}

/**
 * Each media file the card's options show, copied once into the blob store and signed for this read. `failed` is set
 * when a file could not be read at all, not while its copy still runs.
 */
export async function cardMedia(
  deps: AppDeps,
  dir: string,
  card: Card,
  sign: (hash: string) => Promise<string>,
): Promise<{ shown: Map<string, NonNullable<CommandOption['media']>>; failed: boolean }> {
  let failed = false;
  let byKey = copies.get(deps);
  if (!byKey) copies.set(deps, (byKey = new Map()));
  const folder = await realpath(join(dir, card.folder));
  const files = [...new Set(cardOptions(card.file).flatMap((option) => (option.file ? [option.file] : [])))];
  const resolved = new Map<string, NonNullable<CommandOption['media']>>();
  await Promise.all(
    files.map(async (path) => {
      const key = `${card.id}\n${path}`;
      let pending = byKey.get(key);
      if (!pending) {
        pending = queued(deps, () => copy(deps, folder, path));
        byKey.set(key, pending);
        pending.catch((error: unknown) => {
          // Remembered for a while, so a file that cannot be copied is not re-read on every poll.
          setTimeout(() => byKey.delete(key), cardMediaTiming.retryAfterMs).unref();
          deps.log({ event: 'review_card_media_failed', card: card.id, error: (error as Error).name });
        });
      }
      try {
        const stored = await withinWait(pending);
        if (!stored) return;
        resolved.set(path, {
          url: await sign(stored.hash),
          width: stored.width ?? FALLBACK.width,
          height: stored.height ?? FALLBACK.height,
          kind: stored.kind,
        });
      } catch {
        // A missing or unreadable file leaves its option without media; the card still lists.
        failed = true;
      }
    }),
  );
  return { shown: resolved, failed };
}
