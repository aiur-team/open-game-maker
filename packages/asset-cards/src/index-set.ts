import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { basename, join } from 'node:path';

import { loadCatalog } from './catalog-load.js';
import { assertStagedInputs, writeCatalogSnapshot } from './catalog-snapshot.js';
import type { CatalogIndex } from './catalog.js';
import { ID_INDEX_PATH, publishedIndexStarted, sameIdentity, type Identity } from './id-index.js';
import { CATALOG_SNAPSHOT_PATH, INDEX_PATH } from './index-constants.js';
import { ensureIndexDirectory, lockIndex } from './index-lock.js';
import { liveIdentity, stageIndex } from './index-publish.js';
import type { CardIndex } from './types.js';

const SETS = 'sets';
const CURRENT = 'current';
const PARTS = [INDEX_PATH, ID_INDEX_PATH, CATALOG_SNAPSHOT_PATH];
const ABANDONED_MS = 24 * 60 * 60 * 1000;

function linkTarget(path: string): string | undefined {
  try {
    return readlinkSync(path);
  } catch {
    return undefined; // Missing, or a plain file.
  }
}

function replaceLink(path: string, target: string): void {
  if (linkTarget(path) === target) return;
  const temporary = `${path}.${randomUUID()}.tmp`;
  symlinkSync(target, temporary);
  renameSync(temporary, path);
}

/** Remove the set that was live before, and sets whose build was killed. Open readers keep their files. */
function removeOldSets(directory: string, id: string, previous: string | undefined): void {
  const sets = join(directory, SETS);
  for (const name of readdirSync(sets)) {
    if (name === id) continue;
    const path = join(sets, name);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (name === previous || (info && info.mtimeMs < Date.now() - ABANDONED_MS))
      rmSync(path, { recursive: true, force: true });
  }
}

type SetOptions = {
  catalogue?: CatalogIndex;
  sampledAt?: number;
  /** The live card JSON this index was made from; null when there was none. */
  base?: Identity | null;
};

/** Write all three parts into a new folder in `index/sets` and return its name. Nothing live changes. */
async function stageIndexSet(
  root: string,
  index: CardIndex,
  started: number,
  { catalogue, sampledAt }: SetOptions = {},
): Promise<string> {
  const id = randomUUID();
  const staged = join(ensureIndexDirectory(root), SETS, id);
  mkdirSync(staged, { recursive: true });
  try {
    await stageIndex(root, index, staged, started, sampledAt);
    await writeCatalogSnapshot(root, catalogue ?? (await loadCatalog(root, index)), index, started, staged);
    return id;
  } catch (error) {
    rmSync(staged, { recursive: true, force: true });
    throw error;
  }
}

/** Make a staged set the live one, or remove it when it may not replace what is live now. */
async function switchIndexSet(root: string, id: string, started: number, base?: SetOptions['base']): Promise<void> {
  const directory = ensureIndexDirectory(root);
  const current = join(directory, CURRENT);
  const target = join(SETS, id);
  const release = await lockIndex(root);
  try {
    if (!release) throw new Error('could not acquire the card index publication lock');
    if (publishedIndexStarted(root) > started) throw new Error('a newer card index build has already published');
    // What another build added meanwhile, such as imported thumbnails, is not in an index made from the older one.
    if (base !== undefined && !sameBase(base, liveIdentity(root)))
      throw new Error('another build replaced the card index while this set was being built');
    assertStagedInputs(root, join(directory, target));
    const previous = linkTarget(current);
    replaceLink(current, target);
    for (const part of PARTS) replaceLink(join(root, part), join(CURRENT, basename(part)));
    removeOldSets(directory, id, previous && basename(previous));
  } catch (error) {
    if (linkTarget(current) !== target) rmSync(join(directory, target), { recursive: true, force: true });
    throw error;
  } finally {
    await release?.();
  }
}

/** Two missing files are the same base. */
function sameBase(a: Identity | null, b: Identity | null): boolean {
  return a && b ? sameIdentity(a, b) : a === b;
}

/**
 * Build the card JSON, its sidecar and the catalogue snapshot in a folder of their own, then switch all three in by
 * replacing one link (#4872). Until then, and when the build stops anywhere, the last complete set stays live.
 * `index/<part>` links to `current/<part>` and `index/current` to `sets/<id>`. Plain files of an older version, or of
 * an older checkout's writer, become links right after the switch.
 */
export async function publishIndexSet(
  root: string,
  index: CardIndex,
  started: number,
  options: SetOptions = {},
): Promise<void> {
  await switchIndexSet(root, await stageIndexSet(root, index, started, options), started, options.base);
}
