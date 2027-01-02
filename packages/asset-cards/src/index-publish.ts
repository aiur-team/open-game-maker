import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { rename, stat, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

import {
  buildInfo,
  identityOf,
  publishedIdentity,
  publishedIndexStarted,
  writeIdIndex,
  type Identity,
} from './id-index.js';
import { INDEX_PATH } from './index-constants.js';
import { newerEquivalent } from './index-equivalent.js';
import { indexFile, writableIndexFile } from './index-files.js';
import { writeIndexJson } from './index-json.js';
import { ensureIndexDirectory, lockIndex } from './index-lock.js';
import type { CardIndex } from './types.js';

/**
 * Write the index atomically, then its sidecar when the index carries build facts. `sampledAt` backdates the file to
 * when its inputs were sampled, so a card changed after that still reads as newer than the index.
 */
export async function writeIndex(
  root: string,
  index: CardIndex,
  started?: number,
  sampledAt?: number,
): Promise<string> {
  const release = await lockIndex(root);
  if (!release) throw new Error('could not acquire the card index publication lock');
  try {
    return await publishIndex(root, index, started, sampledAt);
  } finally {
    await release();
  }
}

/** The caller holds the index lock. */
export async function publishIndex(
  root: string,
  index: CardIndex,
  started?: number,
  sampledAt?: number,
): Promise<string> {
  const path = writableIndexFile(root, INDEX_PATH);
  const directory = ensureIndexDirectory(root);
  const temporary = join(directory, `.cards.index.${process.pid}.${randomUUID()}.tmp`);
  const info = buildInfo.get(index);
  if (info && started !== undefined && publishedIndexStarted(root) > started) {
    throw new Error('a newer card index build has already published');
  }
  try {
    // Equivalent resolved JSON can carry different source evidence. A build with source facts publishes both.
    if (!info && started !== undefined && (await newerEquivalent(path, temporary, index, started))) {
      const existing = identityOf(await stat(path));
      await unlink(temporary);
      publishedIdentity.set(index, existing);
      return path;
    }
    await unlink(temporary).catch(() => undefined);
    const offsets = await writeIndexJson(temporary, index);
    if (sampledAt !== undefined) await utimes(temporary, new Date(), new Date(sampledAt));
    const written = await stat(temporary);
    await rename(temporary, path);
    const published = await stat(path);
    if (published.dev !== written.dev || published.ino !== written.ino)
      throw new Error(`${INDEX_PATH} was replaced during publication`);
    const identity = identityOf(published);
    if (info) await writeIdIndex(root, index, info, offsets, identity, started ?? Date.now());
    publishedIdentity.set(index, identity);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return path;
}

/** The live card JSON as it is now; null when there is none. */
export function liveIdentity(root: string): Identity | null {
  const info = statSync(join(root, INDEX_PATH), { throwIfNoEntry: false });
  return info ? identityOf(info) : null;
}

/** Write the card JSON and its sidecar into the folder of a set that is not live yet. */
export async function stageIndex(
  root: string,
  index: CardIndex,
  staged: string,
  started: number,
  sampledAt?: number,
): Promise<void> {
  const info = buildInfo.get(index);
  if (!info) throw new Error('an index set needs the facts of its build');
  const path = indexFile(root, INDEX_PATH, staged);
  const offsets = await writeIndexJson(path, index);
  if (sampledAt !== undefined) await utimes(path, new Date(), new Date(sampledAt));
  const identity = identityOf(await stat(path));
  await writeIdIndex(root, index, info, offsets, identity, started, staged);
  publishedIdentity.set(index, identity);
}
