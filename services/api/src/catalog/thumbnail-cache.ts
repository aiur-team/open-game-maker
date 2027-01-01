import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, opendir, readFile, realpath, rename, stat, statfs, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import sharp from 'sharp';

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
type Thumbnail = { digest: string; bytes: Buffer; persisted: boolean };
export type ThumbnailSource = string | Buffer | { identity: string; load(): Promise<Buffer> };
type Job = {
  promise: Promise<Thumbnail>;
  controller: AbortController;
  subscribers: number;
  settled: boolean;
  writing: boolean;
};
const pending = new Map<string, Job>();
let active = 0;
const waiting: { grant(): void }[] = [];

async function withSlot<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  if (active < 2) active++;
  else
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const position = waiting.indexOf(waiter);
        if (position >= 0) waiting.splice(position, 1);
        signal.removeEventListener('abort', onAbort);
        reject(signal.reason);
      };
      const waiter = {
        grant() {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      waiting.push(waiter);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  try {
    signal.throwIfAborted();
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next.grant();
    else active--;
  }
}

/** One canceled viewer must not cancel the same thumbnail for another viewer. */
function subscribe(key: string, job: Job, signal?: AbortSignal): Promise<Thumbnail> {
  if (signal?.aborted) {
    if (job.subscribers === 0 && !job.settled) {
      if (pending.get(key) === job) pending.delete(key);
      job.controller.abort();
    }
    return Promise.reject(signal.reason);
  }
  job.subscribers++;
  return new Promise((resolve, reject) => {
    let listening = true;
    const finish = () => {
      if (!listening) return;
      listening = false;
      signal?.removeEventListener('abort', onAbort);
      job.subscribers--;
      if (job.subscribers === 0 && !job.settled) {
        if (pending.get(key) === job) pending.delete(key);
        job.controller.abort();
      }
    };
    const onAbort = () => {
      finish();
      if (job.subscribers === 0 && !job.settled && job.writing) {
        // Drain an in-flight write before the last viewer's cancellation completes.
        void job.promise.then(
          () => reject(signal?.reason),
          () => reject(signal?.reason),
        );
      } else reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    job.promise.then(
      (value) => {
        if (!listening) return;
        finish();
        resolve(value);
      },
      (error: unknown) => {
        if (!listening) return;
        finish();
        reject(error);
      },
    );
  });
}

/** Refuse symlinked cache directories: derivatives contain private paid-pack previews. */
async function cacheDirectory(root: string): Promise<string> {
  const base = await realpath(root);
  let directory = base;
  for (const part of ['private', 'catalogue-thumbnails', 'tiles-v4']) {
    directory = join(directory, part);
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(directory)) !== directory)
      throw new Error('unsafe thumbnail cache directory');
  }
  return directory;
}

async function atomicWrite(path: string, bytes: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function cached(directory: string, key: string): Promise<Thumbnail | undefined> {
  try {
    const pointer = join(directory, `${key}.ref`);
    if (!(await lstat(pointer)).isFile() || (await lstat(pointer)).isSymbolicLink()) return;
    const digest = (await readFile(pointer, 'utf8')).trim();
    if (!/^[a-f0-9]{64}$/.test(digest)) return;
    const path = join(directory, `${digest}.webp`);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) return;
    const bytes = await readFile(path);
    return hash(bytes) === digest && bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)
      ? { digest, bytes, persisted: true }
      : undefined;
  } catch {
    return;
  }
}

/** A catalogue tile never exceeds this many bytes, so browsing costs the same whatever the original weighs (#3443). */
export const TILE_MAX_BYTES = 30_000;
const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:ogm="urn:ogm:catalogue" ogm:restriction="${PRIVATE_CATALOGUE_TILE_MARKER}"/></rdf:RDF></x:xmpmeta>`;
/** Largest first: pixel art keeps lossless at 256 px when it fits, then quality, size and finally motion give way. */
const TILE_STEPS = [
  { size: 256, lossless: true, quality: 78, animated: true },
  { size: 256, lossless: false, quality: 78, animated: true },
  { size: 256, lossless: false, quality: 55, animated: true },
  { size: 192, lossless: false, quality: 50, animated: true },
  { size: 128, lossless: false, quality: 45, animated: true },
  { size: 128, lossless: false, quality: 45, animated: false },
  { size: 64, lossless: false, quality: 35, animated: false },
];

/** The ground behind dark art, the one drawn models stand on. */
const LIGHT_GROUND = '#e9e0cb';
/** Art darker than this (0 to 255, over its visible pixels) cannot be seen on the dark tile. */
const DARK_ART = 55;

/** Art small in an empty picture is cut to what is drawn, and dark art gets a light ground (#3821). */
async function readable(input: string | Buffer): Promise<string | Buffer> {
  const picture = sharp(input, { limitInputPixels: 100_000_000 });
  const { hasAlpha, pages = 1, width = 0, height = 0 } = await picture.metadata();
  if (!hasAlpha || pages > 1) return input;
  const { data, info } = await picture
    .ensureAlpha()
    .resize(128, 128, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let light = 0;
  let drawn = 0;
  let [left, top, right, bottom] = [info.width, info.height, -1, -1];
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha < 8) continue;
    const x = (at / 4) % info.width;
    const y = Math.floor(at / 4 / info.width);
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
    light += alpha * (0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!);
    drawn += alpha;
  }
  if (!drawn) return input;
  const dark = light / drawn < DARK_ART;
  // A tight picture stays as it is; a cut keeps a little air.
  const tight = Math.max((right - left + 1) / info.width, (bottom - top + 1) / info.height) > 0.7;
  if (tight && !dark) return input;
  const scale = width / info.width;
  const x = tight ? 0 : Math.max(0, Math.floor((left - 2) * scale));
  const y = tight ? 0 : Math.max(0, Math.floor((top - 2) * scale));
  const cut = {
    left: x,
    top: y,
    width: tight ? width : Math.min(width - x, Math.ceil((right + 3) * scale) - x),
    height: tight ? height : Math.min(height - y, Math.ceil((bottom + 3) * scale) - y),
  };
  const shown = sharp(input, { limitInputPixels: 100_000_000 }).extract(cut);
  if (!dark) return shown.png().toBuffer();
  const side = Math.max(cut.width, cut.height);
  const [beside, above] = [Math.floor((side - cut.width) / 2), Math.floor((side - cut.height) / 2)];
  return shown
    .flatten({ background: LIGHT_GROUND })
    .extend({
      left: beside,
      right: side - cut.width - beside,
      top: above,
      bottom: side - cut.height - above,
      background: LIGHT_GROUND,
    })
    .png()
    .toBuffer();
}

async function encodeTile(original: string | Buffer, pixel: boolean, signal: AbortSignal): Promise<Buffer> {
  const input = await readable(original);
  for (const step of TILE_STEPS) {
    if (step.lossless && !pixel) continue;
    signal.throwIfAborted();
    const bytes = await sharp(input, { animated: step.animated, limitInputPixels: 100_000_000 })
      .rotate()
      .resize(step.size, step.size, {
        fit: 'inside',
        withoutEnlargement: true,
        kernel: pixel ? 'nearest' : 'lanczos3',
      })
      .webp(step.lossless ? { lossless: true } : { quality: step.quality })
      .withXmp(XMP)
      .toBuffer();
    if (bytes.length <= TILE_MAX_BYTES) return bytes;
  }
  throw new Error(`thumbnail exceeds ${TILE_MAX_BYTES} bytes`);
}

async function tileKey(source: ThumbnailSource, pixel: boolean): Promise<string> {
  const identity = Buffer.isBuffer(source)
    ? hash(source)
    : typeof source === 'string'
      ? await stat(source).then((info) =>
          [source, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('\0'),
        )
      : source.identity;
  return hash(`webp-256-v6\0${pixel}\0${identity}`);
}

/** The persisted tile's size, without generating one: undefined means the next viewer would make it. */
export async function cachedThumbnailBytes(root: string, source: ThumbnailSource, pixel: boolean) {
  const directory = await cacheDirectory(root).catch(() => undefined);
  return directory ? (await cached(directory, await tileKey(source, pixel)))?.bytes.length : undefined;
}

/** Persist each derivative once; the URL digest names the actual output bytes, not a mutable source path. */
export async function optimizedThumbnail(
  root: string,
  source: ThumbnailSource,
  options: {
    pixel?: boolean;
    beforeGenerate?: () => Promise<boolean>;
    signal?: AbortSignal;
  } = {},
): Promise<Thumbnail> {
  const { pixel = false, beforeGenerate, signal } = options;
  signal?.throwIfAborted();
  const key = await tileKey(source, pixel);
  const directory = await cacheDirectory(root).catch(() => undefined);
  const existing = directory ? await cached(directory, key) : undefined;
  signal?.throwIfAborted();
  if (existing) return existing;
  const pendingKey = `${directory ?? root}\0${key}`;
  const previous = pending.get(pendingKey);
  if (previous) return subscribe(pendingKey, previous, signal);
  const controller = new AbortController();
  const job: Job = { promise: undefined!, controller, subscribers: 0, settled: false, writing: false };
  job.promise = (async () => {
    if (beforeGenerate && !(await beforeGenerate())) throw new Error('private thumbnail protection unavailable');
    return withSlot(controller.signal, async () => {
      const again = directory ? await cached(directory, key) : undefined;
      controller.signal.throwIfAborted();
      if (again) return again;
      const input = typeof source === 'object' && !Buffer.isBuffer(source) ? await source.load() : source;
      controller.signal.throwIfAborted();
      const bytes = await encodeTile(input, pixel, controller.signal);
      controller.signal.throwIfAborted();
      if (!bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)) throw new Error('private thumbnail marker missing');
      const digest = hash(bytes);
      let persisted = false;
      if (directory) {
        try {
          const space = await statfs(directory);
          controller.signal.throwIfAborted();
          if (space.bavail * space.bsize < 1024 ** 3 + bytes.length * 2) throw new Error('thumbnail disk reserve');
          job.writing = true;
          await atomicWrite(join(directory, `${digest}.webp`), bytes);
          await atomicWrite(join(directory, `${key}.ref`), digest);
          persisted = true;
        } catch {
          // A read-only or full cache must not make the catalogue unusable.
        }
      }
      return { digest, bytes, persisted };
    });
  })();
  pending.set(pendingKey, job);
  const finish = () => {
    job.settled = true;
    if (pending.get(pendingKey) === job) pending.delete(pendingKey);
  };
  void job.promise.then(finish, finish);
  return subscribe(pendingKey, job, signal);
}

/** Include pointers and older derivatives when reporting the host's cache footprint. */
export async function thumbnailCacheInventory(root: string) {
  let files = 0;
  let logicalBytes = 0;
  let allocatedBytes = 0;
  const directory = await cacheDirectory(root).catch(() => undefined);
  if (directory) {
    for await (const entry of await opendir(directory)) {
      if (!entry.isFile()) continue;
      const info = await lstat(join(directory, entry.name));
      if (!info.isFile() || info.isSymbolicLink()) continue;
      files++;
      logicalBytes += info.size;
      allocatedBytes += info.blocks * 512;
    }
  }
  return { files, logicalBytes, allocatedBytes };
}
