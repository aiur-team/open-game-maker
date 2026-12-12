import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { cardTaxonomy, classifyTaxonomy, packOf, resolve, setFor } from '@ogm/asset-cards';
import type { CardSet } from './cards.js';
import type { AssetCard } from '@ogm/contracts';
import { prepareAudioPreviews } from './intake-audio-previews.js';

type TaxonomyPublication = { taxonomy_error?: string };

async function tryPublishTaxonomy(publish: () => Promise<void>): Promise<TaxonomyPublication> {
  try {
    await publish();
    return {};
  } catch (error) {
    return { taxonomy_error: error instanceof Error ? error.message : String(error) };
  }
}

/** Publish card facts and a versioned, reproducible taxonomy assignment for each ingested asset. */
export async function publishCards(
  packRoot: string,
  cards: CardSet,
  writeJson: (path: string, value: unknown) => Promise<void>,
  top: 'packs' | 'inspiration' = 'packs',
): Promise<TaxonomyPublication> {
  const pack = packOf(cards.collection.id);
  if (!pack || !/^[a-z0-9][a-z0-9-]*$/u.test(pack)) throw new Error('Collection has no valid pack ID');
  const collections = { [cards.collection.id]: cards.collection };
  const preview = await tryPublishTaxonomy(() =>
    prepareAudioPreviews(packRoot, pack, cards.assets, writeJson, {
      top,
      canDecode: (card) => {
        try {
          const uses = resolve(card, collections).resolved.rights.uses;
          return uses.includes('in-game') || uses.includes('vision-input');
        } catch {
          return false;
        }
      },
    }),
  );
  const cardRoot = join(packRoot, 'cards');
  const published = new Set<string>();
  for (const card of cards.assets) {
    const local = card.id.split('/').at(-1)?.split('@')[0] ?? randomBytes(5).toString('hex');
    const name = `${local}.card.json`;
    published.add(name);
    await writeJson(join(cardRoot, name), card);
  }
  try {
    for (const name of await readdir(cardRoot)) {
      if (name.endsWith('.card.json') && !published.has(name)) await rm(join(cardRoot, name));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await writeJson(join(packRoot, 'collection.card.json'), cards.collection);
  const taxonomy = await tryPublishTaxonomy(() => publishTaxonomy(packRoot, cards, writeJson));
  if (!preview.taxonomy_error) return taxonomy;
  return {
    taxonomy_error: [`Audio previews: ${preview.taxonomy_error}`, taxonomy.taxonomy_error].filter(Boolean).join('. '),
  };
}

export async function publishTaxonomy(
  packRoot: string,
  cards: CardSet,
  writeJson: (path: string, value: unknown) => Promise<void>,
): Promise<void> {
  const pack = packOf(cards.collection.id);
  if (!pack || !/^[a-z0-9][a-z0-9-]*$/u.test(pack)) throw new Error('Collection has no valid pack ID');
  const fallbackSet = setFor(pack)?.id;
  const collections = { [cards.collection.id]: cards.collection };
  const ordered = [...cards.assets].sort((a, b) => a.id.localeCompare(b.id));
  const assets = ordered.map((card) => {
    try {
      return cardTaxonomy(resolve(card, collections), pack, fallbackSet, cards.collection);
    } catch {
      // Invalid rights remain unclassified; intake already reports the card's validation errors.
      return classifyTaxonomy({ id: card.id, pack, kind: '' });
    }
  });
  const source = createHash('sha256')
    .update(JSON.stringify([cards.collection, ordered]))
    .digest('hex');
  await writeJson(join(packRoot, 'taxonomy.v1.json'), { version: 1, source, assets });
}

/** A licence confirmation changes inherited facts after intake; refresh an existing assignment alongside it. */
export async function refreshPublishedTaxonomy(
  packRoot: string,
  collection: AssetCard,
  writeJson: (path: string, value: unknown) => Promise<void>,
): Promise<TaxonomyPublication> {
  return tryPublishTaxonomy(async () => {
    const directory = join(packRoot, 'cards');
    const entries = await readdir(directory, { withFileTypes: true, recursive: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      },
    );
    const assets: AssetCard[] = [];
    const paths = entries
      .filter((item) => item.isFile() && item.name.endsWith('.card.json'))
      .map((item) => join(item.parentPath, item.name))
      .sort();
    for (const path of paths) {
      assets.push(JSON.parse(await readFile(path, 'utf8')) as AssetCard);
    }
    await publishTaxonomy(packRoot, { collection, assets, validationErrors: [] }, writeJson);
  });
}
