import {
  atlasRevision,
  catalogTaxonomyTree,
  styleFamiliesRevision,
  type CatalogIndex,
  type CatalogTaxonomyOptions,
} from '@ogm/asset-cards';

type Tree = Awaited<ReturnType<typeof catalogTaxonomyTree>>;
type Entry = { pending: boolean; value: Promise<Tree> };
const indexes = new WeakMap<CatalogIndex, Map<string, Entry>>();
const tails = new WeakMap<CatalogIndex, Promise<void>>();

/** Coalesce identical requests and bound concurrent scans of a catalogue generation. */
export function cachedTaxonomyTree(index: CatalogIndex, options: CatalogTaxonomyOptions): Promise<Tree> | undefined {
  let entries = indexes.get(index);
  if (!entries) indexes.set(index, (entries = new Map()));
  const sorted = (items: readonly string[] | undefined) => (items ? [...new Set(items)].sort() : undefined);
  const key = JSON.stringify({
    generation: index.generation,
    length: index.assets.length,
    atlas: index.atlas ? atlasRevision(index.atlas.root) : undefined,
    families: styleFamiliesRevision(),
    view: options.view,
    camera: options.camera,
    license: options.license,
    ids: sorted(options.allowedIds),
    packs: sorted(options.allowedPacks),
    excluded: sorted(options.excludedIds),
    disliked: sorted(options.dislikedIds),
    all: options.all,
    state: options.state,
  });
  const hit = entries.get(key);
  if (hit) {
    entries.delete(key);
    entries.set(key, hit);
    return hit.value;
  }
  while (entries.size >= 16) {
    const completed = [...entries].find(([, entry]) => !entry.pending)?.[0];
    if (completed === undefined) return undefined;
    entries.delete(completed);
  }
  const previous = tails.get(index);
  const value = previous
    ? previous.then(() => catalogTaxonomyTree(index, options))
    : catalogTaxonomyTree(index, options);
  const entry: Entry = { pending: true, value };
  entries.set(key, entry);
  const tail = value.then(
    () => undefined,
    () => undefined,
  );
  tails.set(index, tail);
  void tail.then(() => {
    if (tails.get(index) === tail) tails.delete(index);
  });
  void entry.value.then(
    () => {
      entry.pending = false;
    },
    () => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  );
  return entry.value;
}
