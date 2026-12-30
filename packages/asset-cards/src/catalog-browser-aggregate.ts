import {
  browserCountOrder,
  browserPathForQuery,
  browserViews,
  isBrowserAudio,
  type BrowserCategory,
  type BrowserNode,
  type BrowserQuery,
} from './catalog-browser.js';
import { catalogPreviewImage, catalogTileImage } from './catalog-media.js';
import { generatedSets } from './catalog-state.js';
import type { CatalogAsset } from './catalog.js';

type CategoryState = BrowserCategory & { packIds: Set<string>; representatives: Map<string, CatalogAsset> };
export type BrowserAggregateState = {
  trail: BrowserNode[];
  views: string[];
  categories: (BrowserCategory & { packIds: string[]; representatives: [string, CatalogAsset][] })[];
};

const preferredArtwork = (asset: CatalogAsset) => Boolean(catalogPreviewImage(asset) || isBrowserAudio(asset));

/** Sprite Forge output lives in its own `*-generated` packs: ours, so it isn't counted as a pack. */
const packTally = (packIds: string[]): Pick<BrowserCategory, 'packs' | 'ours'> => {
  const packs = packIds.filter((id) => !id.endsWith('-generated')).length;
  return packs < packIds.length ? { packs, ours: true } : { packs };
};

/** Fill spare sample slots with source-only cards, replacing them if explicit artwork is available. */
function addSample(samples: CatalogAsset[], candidate: CatalogAsset, limit: number, distinctPacks: boolean) {
  const preferred = preferredArtwork(candidate);
  const duplicate = distinctPacks ? samples.findIndex((sample) => sample.pack.id === candidate.pack.id) : -1;
  if (duplicate >= 0) {
    if (!preferred || preferredArtwork(samples[duplicate]!)) return false;
    samples.splice(duplicate, 1);
  }
  const fallback = preferred ? samples.findIndex((sample) => !preferredArtwork(sample)) : -1;
  if (fallback >= 0) samples.splice(fallback, 0, candidate);
  else if (samples.length < limit) samples.push(candidate);
  else return false;
  if (samples.length > limit) samples.pop();
  return true;
}

/** Accumulate the same category counts and representative art for live and published browser pages. */
export function catalogBrowserAggregate(
  browse: BrowserQuery,
  initial?: BrowserAggregateState,
  remember?: (asset: CatalogAsset) => void,
) {
  const categories = new Map<string, CategoryState>(
    initial?.categories.map(({ packIds, representatives, ...category }) => [
      category.id,
      {
        ...category,
        samples: [...category.samples],
        packIds: new Set(packIds),
        representatives: new Map(representatives),
      },
    ]),
  );
  const views = new Set(initial?.views);
  let trail = initial?.trail ?? [];
  const root = browse.path.length === 0;
  const add = (
    asset: CatalogAsset,
    amount: number,
    samples: readonly CatalogAsset[] = [asset],
    knownPath?: BrowserNode[],
  ) => {
    if (amount === 0) return;
    const path = knownPath ?? browserPathForQuery(asset, browse, generatedSets.get(asset));
    const next = path[browse.path.length];
    trail = path.slice(0, browse.path.length);
    if (path[1]?.id === 'pixel' && browse.path.length >= 2) for (const view of browserViews(asset)) views.add(view);
    if (!next) return;
    let category = categories.get(next.id);
    if (!category)
      categories.set(
        next.id,
        (category = { ...next, count: 0, samples: [], packs: 0, packIds: new Set(), representatives: new Map() }),
      );
    category.count += amount;
    category.packIds.add(asset.pack.id);
    const limit = !root && isBrowserAudio(asset) ? 1 : 4;
    for (const candidate of samples) {
      if (!catalogTileImage(candidate) && !isBrowserAudio(candidate)) continue;
      const child = root && path[1];
      if (child) {
        const prior = category.representatives.get(child.id);
        if (prior ? preferredArtwork(candidate) && !preferredArtwork(prior) : category.representatives.size < limit) {
          category.representatives.set(child.id, candidate);
          remember?.(candidate);
        }
      }
      if (addSample(category.samples, candidate, limit, root)) remember?.(candidate);
    }
  };
  return {
    add,
    get size() {
      return categories.size;
    },
    state(): BrowserAggregateState {
      return {
        trail,
        views: [...views],
        categories: [...categories.values()].map(({ packIds, representatives, ...category }) => ({
          ...category,
          packIds: [...packIds],
          representatives: [...representatives],
        })),
      };
    },
    result() {
      return {
        trail,
        views: [...views],
        categories: [...categories.values()]
          .map(({ packIds, representatives, ...category }) => ({
            ...category,
            ...packTally([...packIds]),
            samples: root
              ? [
                  ...representatives.values(),
                  ...category.samples.filter((sample) => ![...representatives.values()].includes(sample)),
                ].slice(0, 4)
              : category.samples,
          }))
          .sort(browserCountOrder),
      };
    },
  };
}
