import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { buildPackIndex, loadIndex } from './build.js';
import { ATLAS_COLLECTION_ID, atlasDatabasePath } from './atlas.js';
import { warmAtlasCounts } from './atlas-counts.js';
import {
  buildCatalogAsync,
  floorCatalogPackCountsAsync,
  prepareCatalogAsync,
  sortCatalogAssets,
  type CatalogIndex,
  type CatalogPackInput,
} from './catalog.js';
import { loadCatalogLinks } from './catalog-links.js';
import { recoverCatalogCards } from './catalog-recover.js';
import { indexUncardedPacks } from './catalog-uncarded.js';
import { packOf } from './families.js';
import { readToolsPack, TOOLS_PACK } from './tools-pack.js';
import type { CardIndex } from './types.js';
import { NO_USAGE, readUsedIn, usedInByAsset } from './used-in.js';

const catalogueSchema = z.object({
  packs: z.array(
    z.object({
      id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
      vendor: z.string().optional(),
      title: z.string().optional(),
      license: z.string().optional(),
      store_url: z.string().url().optional(),
      card: z.string().nullable().optional(),
      version: z.string().optional(),
      category: z.string().nullable().optional(),
      asset_cards: z.number().int().nonnegative().optional(),
      artist: z.string().optional(),
      styles: z.array(z.string()).optional(),
      subpacks: z.array(z.string()).optional(),
    }),
  ),
});

/** Load both authoritative inputs; card-index freshness is handled by loadIndex. */
export async function loadCatalog(
  root: string,
  existingIndex?: CardIndex,
  indexLoader: typeof loadIndex = loadIndex,
  usageLoader: typeof readUsedIn = readUsedIn,
  thumbnailPacks?: { pack?: CatalogPackInput },
): Promise<CatalogIndex> {
  if (!existingIndex) {
    try {
      const path = atlasDatabasePath(realpathSync(root));
      if (realpathSync(path) === path) warmAtlasCounts(path);
    } catch {
      // Libraries without the optional atlas need no vocabulary counts.
    }
  }
  const result = await readProjection(root, existingIndex, indexLoader, usageLoader, { thumbnailPacks });
  if (existingIndex) await sortCatalogAssets(result);
  else await prepareCatalogAsync(result);
  return result;
}

/** Read a named pack's current cards and source files without loading the shared card index. */
export async function loadPackCatalog(root: string, pack: string): Promise<CatalogIndex> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(pack)) throw new Error(`Invalid pack id: ${pack}`);
  const index = await buildPackIndex(root, [pack], { includeInspiration: true });
  const result = await readProjection(root, index, loadIndex, readUsedIn, { onlyPack: pack });
  if (!result.packs.some(({ id }) => id === pack)) throw new Error(`Unknown pack: ${pack}`);
  await sortCatalogAssets(result);
  return result;
}

async function readProjection(
  root: string,
  existingIndex: CardIndex | undefined,
  indexLoader: typeof loadIndex,
  usageLoader: typeof readUsedIn,
  { thumbnailPacks, onlyPack }: { thumbnailPacks?: { pack?: CatalogPackInput }; onlyPack?: string },
): Promise<CatalogIndex> {
  const [index, raw] = await Promise.all([
    existingIndex ?? indexLoader(root),
    readFile(join(root, 'catalog.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (thumbnailPacks && error.code === 'ENOENT') return '{"packs":[]}';
      throw error;
    }),
  ]);
  const parsed = catalogueSchema.parse(JSON.parse(raw));
  if ((!onlyPack || onlyPack === TOOLS_PACK) && !parsed.packs.some((pack) => pack.id === TOOLS_PACK)) {
    const tools = await readToolsPack(root);
    if (tools) parsed.packs.push(tools);
  }
  if (thumbnailPacks) {
    // Intake can finish before catalog.json has been republished.
    const packs = new Map(parsed.packs.map((pack) => [pack.id, pack]));
    const { pack } = thumbnailPacks;
    if (pack) packs.set(pack.id, { ...packs.get(pack.id), ...pack });
    for (const card of Object.values(index.collections)) {
      const id = packOf(card.id);
      if (
        !id ||
        packs.has(id) ||
        card.library_root !== `packs/${id}` ||
        card.status === 'quarantined' ||
        card.status === 'rejected'
      )
        continue;
      packs.set(id, {
        id,
        title: card.title,
        vendor: card.collection_info?.vendor,
        version: card.collection_info?.version,
        license: card.resolved.license,
      });
    }
    parsed.packs = [...packs.values()];
  }
  if (onlyPack) parsed.packs = parsed.packs.filter((pack) => pack.id === onlyPack);
  const result = await buildCatalogAsync(index, parsed.packs, !existingIndex);
  const atlasCollection = index.collections[ATLAS_COLLECTION_ID];
  result.atlas = {
    root,
    cards: {
      ...index,
      cards: [],
      collections: atlasCollection ? { [ATLAS_COLLECTION_ID]: atlasCollection } : {},
      soundSets: [],
      errors: [],
    },
  };
  await recoverCatalogCards(root, index, result);
  await indexUncardedPacks(root, parsed.packs, result, index);
  await loadCatalogLinks(root, parsed.packs, result);
  await floorCatalogPackCountsAsync(result);
  // A damaged used-in index loses the badges, not the catalogue; the next publish rewrites it.
  const usedIn = await usageLoader(root).catch((error: unknown) => {
    console.error(
      `used-in index unreadable, serving no usage: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { version: 1 as const, games: {} };
  });
  result.usedIn = usedInByAsset(usedIn);
  for (let at = 0; at < result.assets.length; at++) {
    if (at % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const asset = result.assets[at]!;
    asset.usedIn = result.usedIn.get(asset.id) ?? NO_USAGE;
  }
  return result;
}
