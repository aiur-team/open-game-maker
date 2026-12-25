import { ATLAS_COLLECTION_ID, ATLAS_PACK } from './atlas-identity.js';
import { catalogBrowserAggregate } from './catalog-browser-aggregate.js';
import { browserPackAliases, catalogBrowserPath, type BrowserNode } from './catalog-browser.js';
import { catalogSourceTileKind, catalogTileImage } from './catalog-media.js';
import type { CatalogAsset } from './catalog.js';
import type { PublishedCatalog } from './catalog-snapshot.js';
import { generatedSets } from './catalog-state.js';

export type BrowserThumbnailGroup = {
  path: string[];
  packs: string[];
  samples: CatalogAsset[];
};

type BrowserAggregate = ReturnType<typeof catalogBrowserAggregate>;
type Accumulators = Map<string, { path: string[]; browser: BrowserAggregate; canonical: boolean }>;

function accumulator(groups: Accumulators, path: string[], canonical = true): BrowserAggregate {
  const key = JSON.stringify(path);
  let entry = groups.get(key);
  if (!entry) {
    entry = { path, browser: catalogBrowserAggregate({ path, mode: 'categories' }), canonical };
    groups.set(key, entry);
  }
  entry.canonical ||= canonical;
  return entry.browser;
}

function addOrdinaryRows(groups: Accumulators, catalogue: PublishedCatalog) {
  // Match the browser's unfiltered order and reuse its category and sample selection.
  const packTitles = new Map(catalogue.packs.map(({ id, title }) => [id, title]));
  for (const { asset, full } of catalogue.snapshot.rows(undefined, 0, 'browse')) {
    if (asset.cardType === 'collection') continue;
    asset.pack.title = packTitles.get(asset.pack.id) ?? asset.pack.id;
    const path = catalogBrowserPath(asset, generatedSets.get(asset));
    if (!['visual', 'animation', 'vfx'].includes(path[0]!.id)) continue;
    // Older projections omitted the source of unindexed raster cards from their lean rows.
    if (asset.unindexed && catalogSourceTileKind(asset.kind) && !catalogTileImage(asset))
      asset.previews = full().previews;
    for (let length = 0; length < path.length; length++) {
      accumulator(
        groups,
        path.slice(0, length).map(({ id }) => id),
      ).add(asset, 1, undefined, path);
    }
    // A canonical pack page can include rows reachable through a legacy look alias. Accumulate
    // those in browse order, but only emit paths that actually appear in the canonical navigation.
    for (const alias of browserPackAliases(asset, path))
      accumulator(
        groups,
        alias.slice(0, 3).map(({ id }) => id),
        false,
      ).add(asset, 1, undefined, alias);
  }
}

async function addAtlasRows(groups: Accumulators, catalogue: PublishedCatalog, parent: BrowserNode[] = []) {
  const path = parent.map(({ id }) => id);
  const page = await catalogue.snapshot.search({ pack: ATLAS_PACK, browse: { path, mode: 'categories' } }, 4);
  for (const category of page.browser?.categories ?? []) {
    const sample = category.samples[0];
    if (!sample) continue;
    const child = [...parent, category];
    // Atlas navigation uses a collection exemplar and a bounded page of virtual rows.
    const knownPath = [...child, ...catalogBrowserPath(sample).slice(child.length)];
    accumulator(groups, path).add(sample, category.count, category.samples, knownPath);
    if (child.length < 4) await addAtlasRows(groups, catalogue, child);
  }
}

/** The samples that paint visual, animation and effect navigation tiles, without loading every full card. */
export async function browserThumbnailGroups(catalogue: PublishedCatalog): Promise<BrowserThumbnailGroup[]> {
  const groups: Accumulators = new Map();
  addOrdinaryRows(groups, catalogue);
  if (catalogue.atlas?.cards.collections[ATLAS_COLLECTION_ID]) await addAtlasRows(groups, catalogue);
  return [...groups.values()].flatMap(({ path, browser, canonical }) => {
    if (!canonical) return [];
    const packs = new Map(browser.state().categories.map((category) => [category.id, category.packIds]));
    return browser.result().categories.map((category) => ({
      path: [...path, category.id],
      packs: packs.get(category.id) ?? [],
      samples: category.samples,
    }));
  });
}
