import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { INDEX_PATH } from './index-constants.js';
import { scanIndexJson } from './index-scan.js';
import type { CardIndex } from './types.js';

/** What `gm packs index --import-previews` adds to an index entry; card files never carry it. */
type Imported = {
  id?: unknown;
  previews?: Record<string, unknown> & { blob?: Record<string, string> };
  visibility?: string;
};

/** Preview keys and their imported blob hashes by card id, from the entries of an index. */
export function previewBlobsOf(cards: readonly unknown[]): Map<string, Imported['previews']> {
  const found = new Map<string, Imported['previews']>();
  for (const card of cards as readonly Imported[])
    if (typeof card?.id === 'string' && card.previews?.blob) found.set(card.id, card.previews);
  return found;
}

/** The same mapping from the saved index, whatever its format version; empty when it is missing or unreadable. */
export async function readPreviewBlobs(root: string): Promise<Map<string, Imported['previews']>> {
  const mapped: unknown[] = [];
  try {
    scanIndexJson(await readFile(join(root, INDEX_PATH)), (card) => {
      if ((card as Imported)?.previews?.blob) mapped.push(card);
    });
  } catch {
    return new Map();
  }
  return previewBlobsOf(mapped);
}

/**
 * Keep the blob mapping of every preview whose key is unchanged since the saved index (#2327): a full rebuild
 * otherwise drops `previews.blob`, and the public catalogue loses every thumbnail until the next preview import.
 * `visibility` follows the import's rule: private when any mapped preview lives under `private/`.
 */
export function carryPreviewBlobs(previous: Map<string, Imported['previews']>, index: CardIndex): number {
  let carried = 0;
  for (const card of index.cards) {
    const was = previous.get(card.id);
    const entry = card as typeof card & Imported;
    if (!was?.blob || !entry.previews) continue;
    const blob: Record<string, string> = {};
    let isPrivate = false;
    for (const [kind, hash] of Object.entries(was.blob)) {
      const key = entry.previews[kind];
      if (typeof key !== 'string' || key !== was[kind]) continue;
      blob[kind] = hash;
      if (key.startsWith('private/')) isPrivate = true;
    }
    if (Object.keys(blob).length === 0) continue;
    entry.previews.blob = blob;
    entry.visibility = isPrivate ? 'private' : 'library';
    carried += 1;
  }
  return carried;
}
