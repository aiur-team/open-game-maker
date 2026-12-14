import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildPackIndex, cardById } from '@ogm/asset-cards';

import { repoVisibility } from '../context.js';
import { collectionParts, rightsForCard } from '@ogm/asset-cards/lock-entry';

type Snapshot = {
  assets_root: string;
  game_dir: string;
  source_rights: Record<string, unknown>;
  source_generation: Record<string, string | null>;
};

/** Re-read source cards from disk immediately before the renderer publishes pixels. */
export async function checkRights(snapshot: Snapshot): Promise<void> {
  const ids = Object.keys(snapshot.source_rights);
  const index = await buildPackIndex(
    snapshot.assets_root,
    ids.map((id) => collectionParts(id).slug),
  );
  const visibility = await repoVisibility(snapshot.game_dir);
  for (const id of ids) {
    const card = cardById(snapshot.assets_root, index, id);
    const collection = card?.collection ? index.collections[card.collection] : undefined;
    if (
      !card ||
      !collection ||
      card.status === 'quarantined' ||
      card.status === 'rejected' ||
      !card.resolved.rights.uses.includes('in-game') ||
      card.resolved.rights.redistribution === 'none' ||
      (visibility === 'public' && card.resolved.rights.audience !== 'public') ||
      JSON.stringify(rightsForCard(card, index.collections)) !== JSON.stringify(snapshot.source_rights[id]) ||
      (card.generation?.method ?? null) !== snapshot.source_generation[id]
    ) {
      throw new Error(`source rights changed during rendering: ${id}`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const job = JSON.parse(await readFile(process.argv[2]!, 'utf8')) as { rights_snapshot: Snapshot };
  await checkRights(job.rights_snapshot);
}
