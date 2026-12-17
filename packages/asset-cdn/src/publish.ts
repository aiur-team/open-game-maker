import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
    if (!/^[0-9a-f]{64}$/u.test(entry.sha256)) throw new CdnPublishError('plan_hash_invalid');
    const named = OBJECT_KEY.exec(basename(entry.url.split(/[?#]/u)[0]!));
    const path = entry.sourcePath ?? entry.url.split(/[?#]/u)[0]!;
    const extension = named ? named[2]! : extname(path).slice(1).toLowerCase() || 'bin';
    const key = `${entry.sha256}.${extension}`;
    if (!OBJECT_KEY.test(key)) throw new CdnPublishError('plan_extension_invalid', key);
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
 * Uploads every referenced object the store lacks, then HEADs every referenced object and checks its size and
 * SHA-256. Throws before returning if any object is missing or wrong, so the caller flips the live pointer only after
 * this resolves.
 */
export async function uploadAndVerify(
  target: CdnTarget,
  objects: readonly CdnObject[],
): Promise<{ uploaded: string[]; present: string[] }> {
  const uploaded: string[] = [];
  const present: string[] = [];
  for (const object of objects) {
    // A stored copy with the wrong size or hash is overwritten, so one bad write cannot block every later publish.
    if (matches(await headOf(target, object.key), object)) {
      present.push(object.key);
      continue;
    }
    const bytes = await firstReadable(object.files);
    if (!bytes) throw new CdnPublishError('object_file_missing', object.key);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== object.sha256 || bytes.length !== object.bytes) {
      throw new CdnPublishError('object_file_mismatch', object.key);
    }
    try {
      await target.put(object.key, bytes);
    } catch {
      throw new CdnPublishError('upload_failed', object.key);
    }
    uploaded.push(object.key);
  }
  for (const object of objects) {
    const head = await headOf(target, object.key);
    if (!head) throw new CdnPublishError('head_missing', object.key);
    if (!matches(head, object)) throw new CdnPublishError('head_mismatch', object.key);
  }
  return { uploaded, present };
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

async function firstReadable(files: readonly string[]): Promise<Buffer | null> {
  for (const file of files) {
    try {
      return await readFile(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return null;
}

/** Uploads and verifies the objects a completed build's `assets/cache-plan.json` references. */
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
  return uploadAndVerify(target, referencedObjects(entries, buildRoot, sharedRoot));
}
