import {
  browserCountOrder,
  browserPathForQuery,
  browserViews,
  isBrowserAudio,
  type BrowserCategory,
  type BrowserNode,
  type BrowserQuery,
} from './catalog-browser.js';
import { generatedSets } from './catalog-state.js';
import type { CatalogAsset } from './catalog.js';

type CategoryState = BrowserCategory & { packIds: Set<string>; representatives: Map<string, CatalogAsset> };
export type BrowserAggregateState = {
  trail: BrowserNode[];
  views: string[];
  categories: (BrowserCategory & { packIds: string[]; representatives: [string, CatalogAsset][] })[];
};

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
  const hasArtwork = (asset: CatalogAsset) =>
    asset.previews.thumb ||
    asset.previews.specimen ||
    asset.previews.diorama ||
    asset.previews.sheet ||
    isBrowserAudio(asset);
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
      if (!hasArtwork(candidate)) continue;
      const child = root && path[1];
      if (child && category.representatives.size < limit && !category.representatives.has(child.id)) {
        category.representatives.set(child.id, candidate);
        remember?.(candidate);
      }
      if (
        category.samples.length < limit &&
        (!root || !category.samples.some((sample) => sample.pack.id === candidate.pack.id))
      ) {
        category.samples.push(candidate);
        remember?.(candidate);
      }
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
            packs: packIds.size,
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
