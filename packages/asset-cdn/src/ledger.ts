import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { CdnTarget } from './target.js';

const DAY_MS = 86_400_000;
export const DEFAULT_GRACE_DAYS = 14;

/** Which kept builds reference each stored object, and since when an object has had none. */
export type Ledger = {
  version: 1;
  objects: Record<string, { bytes: number; builds: string[]; unreferencedSince?: string }>;
};

export type GcLine = { key: string; bytes: number; action: 'keep' | 'delete' | 'deleted'; why: string };

export async function readLedger(path: string): Promise<Ledger> {
  try {
    const ledger = JSON.parse(await readFile(path, 'utf8')) as Ledger;
    if (ledger?.version !== 1 || typeof ledger.objects !== 'object' || ledger.objects === null) throw new Error();
    return ledger;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, objects: {} };
    throw new Error('cannot read the CDN ledger', { cause: error });
  }
}

export async function writeLedger(path: string, ledger: Ledger): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(ledger, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * Rebuilds every object's references from the kept builds (build id -> object keys) and the store's listing. An
 * object loses its references only here; it is stamped unreferenced the first time a pass sees it without one.
 */
export function updateLedger(
  previous: Ledger,
  kept: ReadonlyMap<string, readonly string[]>,
  stored: ReadonlyMap<string, number>,
  now: Date,
): Ledger {
  const builds = new Map<string, string[]>();
  for (const [buildId, keys] of kept) {
    for (const key of keys) builds.set(key, [...(builds.get(key) ?? []), buildId]);
  }
  const objects: Ledger['objects'] = {};
  for (const [key, bytes] of stored) {
    const referencedBy = [...new Set(builds.get(key) ?? [])].sort();
    const since = previous.objects[key]?.unreferencedSince;
    objects[key] = referencedBy.length
      ? { bytes, builds: referencedBy }
      : { bytes, builds: [], unreferencedSince: since ?? now.toISOString() };
  }
  return { version: 1, objects };
}

/**
 * Deletes stored objects no kept build references once they have been unreferenced for `graceDays`. A dry run unless
 * `apply`. Never uploads anything: a later build that needs a deleted hash uploads it again at its own publish.
 */
export async function collectObjects(input: {
  target: CdnTarget;
  ledger: Ledger;
  kept: ReadonlyMap<string, readonly string[]>;
  now: Date;
  graceDays?: number;
  apply?: boolean;
}): Promise<{ ledger: Ledger; lines: GcLine[] }> {
  const graceDays = input.graceDays ?? DEFAULT_GRACE_DAYS;
  if (!Number.isFinite(graceDays) || graceDays < 0) throw new RangeError('Invalid CDN GC grace period');
  const stored = new Map<string, number>();
  for await (const { key, bytes } of input.target.list()) stored.set(key, bytes);
  const ledger = updateLedger(input.ledger, input.kept, stored, input.now);
  const referenced = new Set([...input.kept.values()].flat());
  const cutoff = input.now.getTime() - graceDays * DAY_MS;
  const lines: GcLine[] = [];
  for (const [key, entry] of Object.entries(ledger.objects)) {
    if (entry.builds.length || referenced.has(key)) {
      lines.push({ key, bytes: entry.bytes, action: 'keep', why: `referenced by ${entry.builds.join(',')}` });
      continue;
    }
    const since = Date.parse(entry.unreferencedSince!);
    if (!(since <= cutoff)) {
      lines.push({ key, bytes: entry.bytes, action: 'keep', why: `unreferenced since ${entry.unreferencedSince}` });
      continue;
    }
    const line: GcLine = {
      key,
      bytes: entry.bytes,
      action: 'delete',
      why: `unreferenced since ${entry.unreferencedSince}`,
    };
    if (input.apply) {
      await input.target.delete(key);
      delete ledger.objects[key];
      line.action = 'deleted';
    }
    lines.push(line);
  }
  return { ledger, lines };
}
