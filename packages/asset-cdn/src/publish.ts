import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';

import { OBJECT_KEY, type CdnTarget, type ObjectHead } from './target.js';

/** The fields of a `cache-plan.json` entry the CDN needs. */
export type PlanEntry = { sha256: string; url: string; bytes: number; sourcePath?: string };
/** `files` lists where the bytes may sit, in order: the build folder, then the shared `_a` blob folder. */
export type CdnObject = { key: string; sha256: string; bytes: number; files: string[] };

export class CdnPublishError extends Error {
  constructor(
    readonly code: string,
    readonly key?: string,
  ) {
    super(key ? `${code}: ${key}` : code);
    this.name = 'CdnPublishError';
  }
}

/**
 * The build's referenced objects, one per hash, with the files that may hold its bytes. A code file sits at its source
 * path; a content-addressed asset (`/a/`, `../a/`) sits in the build's `a/` folder (private builds) or the shared blob
 * folder `sharedRoot` (`<games root>/_a`); any other relative URL names a file inside the build.
 */
export function referencedObjects(entries: readonly PlanEntry[], buildRoot: string, sharedRoot?: string): CdnObject[] {
  const objects = new Map<string, CdnObject>();
  for (const entry of entries) {
    const { key, named, path } = entryKey(entry);
    const inBuild = !isAbsolute(path) && !path.split('/').includes('..');
    let files: string[];
    if (entry.sourcePath || (!named && inBuild)) {
      if (!inBuild) throw new CdnPublishError('plan_path_invalid', key);
      files = [join(buildRoot, path)];
    } else {
      const name = named ? named[0] : key;
      files = [
        join(buildRoot, 'a', name),
        ...(sharedRoot ? [join(sharedRoot, name)] : []),
        ...(inBuild ? [join(buildRoot, path)] : []),
      ];
    }
    const existing = objects.get(key);
    if (existing && existing.bytes !== entry.bytes) throw new CdnPublishError('plan_hash_size_mismatch', key);
    if (!existing) objects.set(key, { key, sha256: entry.sha256, bytes: entry.bytes, files });
  }
  return [...objects.values()].sort((left, right) => left.key.localeCompare(right.key));
}

/**
 * The store key of a plan entry: the extension of its `/a/<sha256>.<ext>` name, else of its path, else `bin`. `ref` and
 * `runtime` belong to the platform (frame.ts): a ref's name is a hash too, so a game's own `.ref` file could take the
 * place of another build's ref.
 */
export function entryKey(entry: PlanEntry) {
  if (!/^[0-9a-f]{64}$/u.test(entry.sha256)) throw new CdnPublishError('plan_hash_invalid');
  const named = OBJECT_KEY.exec(basename(entry.url.split(/[?#]/u)[0]!));
  const path = entry.sourcePath ?? entry.url.split(/[?#]/u)[0]!;
  const extension = named ? named[2]! : extname(path).slice(1).toLowerCase() || 'bin';
  const key = `${entry.sha256}.${/^(?:ref|runtime)$/u.test(extension) ? 'bin' : extension}`;
  if (!OBJECT_KEY.test(key)) throw new CdnPublishError('plan_extension_invalid', key);
  return { key, named, path };
}

/**
 * HEADs every referenced object, checks its size and SHA-256, uploads those that are missing or wrong, and checks these
 * again. Throws before returning if any object is still missing or wrong, so the caller flips the live pointer only
 * after this resolves.
 */
export async function uploadAndVerify(
  target: CdnTarget,
  objects: readonly CdnObject[],
): Promise<{ uploaded: string[]; present: string[] }> {
  const uploaded: string[] = [];
  const present: string[] = [];
  await eachLimited(objects, async (object) => {
    /* The build must hold the bytes even when the store already does: the games Worker serves whatever a build's
     * manifest names, so a plan entry naming another game's hash with no file behind it must fail here (#3324). */
    const bytes = await firstReadable(object.files);
    if (!bytes) throw new CdnPublishError('object_file_missing', object.key);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== object.sha256 || bytes.length !== object.bytes) {
      throw new CdnPublishError('object_file_mismatch', object.key);
    }
    // A stored copy with the wrong size or hash is overwritten, so one bad write cannot block every later publish.
    if (matches(await headOf(target, object.key), object)) {
      present.push(object.key);
      return;
    }
    try {
      await target.put(object.key, bytes);
    } catch {
      throw new CdnPublishError('upload_failed', object.key);
    }
    uploaded.push(object.key);
  });
  const fresh = new Set(uploaded);
  await eachLimited(
    objects.filter(({ key }) => fresh.has(key)),
    async (object) => {
      const head = await headOf(target, object.key);
      if (!head) throw new CdnPublishError('head_missing', object.key);
      if (!matches(head, object)) throw new CdnPublishError('head_mismatch', object.key);
    },
  );
  return { uploaded: uploaded.sort(), present: present.sort() };
}

/** Requests in flight at once: publish holds the artifact lock while it talks to the store, so keep that short. */
const CONCURRENCY = 8;

/** Runs `task` over `items`, `CONCURRENCY` at a time; the first failure stops new work and is thrown. */
async function eachLimited<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        await task(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  const rejected = results.find((result) => result.status === 'rejected');
  if (rejected) throw rejected.reason;
}

async function headOf(target: CdnTarget, key: string): Promise<ObjectHead | null> {
  try {
    return await target.head(key);
  } catch {
    throw new CdnPublishError('head_failed', key);
  }
}

function matches(head: ObjectHead | null, object: CdnObject): boolean {
  return head !== null && head.bytes === object.bytes && head.sha256.toLowerCase() === object.sha256;
}

export async function firstReadable(files: readonly string[]): Promise<Buffer | null> {
  for (const file of files) {
    try {
      return await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return null;
}

/** Where a build records its CDN manifest's key; GC keeps the manifest object as long as the build is kept. */
export const MANIFEST_FILE = '.ogm-cdn-manifest';

/** The content-addressed list of a build's files that promotion (#3321) fetches and checks. */
export type CdnManifest = { version: 1; entries: { path: string; sha256: string; size: number; key: string }[] };

export function buildManifest(entries: readonly PlanEntry[]): CdnManifest {
  return {
    version: 1,
    entries: entries
      .map((entry) => ({
        path: entryKey(entry).path,
        sha256: entry.sha256,
        size: entry.bytes,
        key: entryKey(entry).key,
      }))
      // Code-unit order, not locale order, so the same plan gives the same bytes and key on every host.
      .sort((left, right) => compare(left.path, right.path) || compare(left.sha256, right.sha256)),
  };
}

/** The manifest's exact bytes: its hash is its name. */
export const manifestText = (entries: readonly PlanEntry[]) => `${JSON.stringify(buildManifest(entries))}\n`;

const compare = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Uploads and verifies the objects a completed build's `assets/cache-plan.json` references, then its manifest at
 * `<sha256>.json`, and records the manifest key in the build folder.
 */
export async function publishBuildObjects(target: CdnTarget, buildRoot: string, sharedRoot?: string) {
  let entries: PlanEntry[];
  try {
    const plan = JSON.parse(await readFile(join(buildRoot, 'assets', 'cache-plan.json'), 'utf8')) as {
      entries?: PlanEntry[];
    };
    if (!Array.isArray(plan.entries)) throw new Error();
    entries = plan.entries;
  } catch {
    throw new CdnPublishError('cache_plan_unreadable');
  }
  const result = await uploadAndVerify(target, referencedObjects(entries, buildRoot, sharedRoot));
  const bytes = Buffer.from(manifestText(entries));
  const manifest = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  const object = { key: `${manifest.sha256}.json`, ...manifest, files: [] };
  if (!matches(await headOf(target, object.key), object)) {
    await target.put(object.key, bytes).catch(() => {
      throw new CdnPublishError('upload_failed', object.key);
    });
  }
  const head = await headOf(target, object.key);
  if (!head) throw new CdnPublishError('head_missing', object.key);
  if (!matches(head, object)) throw new CdnPublishError('head_mismatch', object.key);
  await writeFile(join(buildRoot, MANIFEST_FILE), `${object.key}\n`);
  return { ...result, manifest: object.key };
}
