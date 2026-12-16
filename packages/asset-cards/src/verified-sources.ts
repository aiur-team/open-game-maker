import type { LockEntry } from '@ogm/contracts';

import { buildPackIndex } from './build.js';
import { cardById } from './atlas.js';
import { packOf } from './families.js';
import { rightsForCard } from './lock-entry.js';
import type { CardIndex } from './types.js';

export type Source = Pick<LockEntry, 'id' | 'license' | 'rights' | 'derived_from' | 'meta'>;
const issuedSources = new WeakSet<object>();

/** Resolve source rights from current validated cards, including their recorded ancestors. */
export async function verifiedAssetSources(root: string, ids: Iterable<string>): Promise<ReadonlyMap<string, Source>> {
  const indexes = new Map<string, Promise<CardIndex>>();
  const sources = new Map<string, Source>();
  const seen = new Set<string>();
  const pending = [...ids];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const pack = packOf(id);
    if (!pack || !/^t[12]:/.test(id)) continue;
    let load = indexes.get(pack);
    if (!load) {
      load = buildPackIndex(root, [pack], { includeInspiration: true });
      indexes.set(pack, load);
    }
    const index = await load;
    const matches = index.cards.filter((card) => card.id === id);
    if (matches.length > 1) continue;
    const card = matches[0] ?? cardById(root, index, id);
    if (!card || card.card_type !== 'asset' || card.status === 'quarantined' || card.status === 'rejected') continue;
    const collection = card.collection ? index.collections[card.collection] : undefined;
    if (card.collection && (!collection || collection.status === 'quarantined' || collection.status === 'rejected')) {
      continue;
    }
    if (card.collection) {
      const parents = index.cards.filter(
        (candidate) => candidate.card_type === 'collection' && candidate.id === card.collection,
      );
      if (parents.length !== 1 || parents[0]?.library_root !== card.library_root) continue;
    }
    // Sprite Forge recipes can contain additional rights-bearing sources not recorded on the card.
    if (card.generated?.method === '3d-render') continue;
    const derived_from = [
      ...new Set([
        ...(card.generated?.derived_from ?? []),
        ...(card.related ?? []).flatMap(({ rel, id: source }) => (rel === 'derived-from' ? [source] : [])),
      ]),
    ];
    sources.set(id, {
      id,
      license: card.resolved.license,
      rights: rightsForCard(card, index.collections),
      ...(derived_from.length ? { derived_from } : {}),
    });
    pending.push(...derived_from);
  }
  return issueAssetSources(sources.values());
}

/** Build the immutable source view used by the rights boundary. */
export function issueAssetSources(values: Iterable<Source>): ReadonlyMap<string, Source> {
  const sources = new Map([...values].map((source) => [source.id, structuredClone(source)]));
  for (const source of sources.values()) {
    Object.freeze(source.rights.uses);
    Object.freeze(source.rights);
    if (source.derived_from) Object.freeze(source.derived_from);
    Object.freeze(source);
  }
  const view: ReadonlyMap<string, Source> = Object.freeze({
    get size() {
      return sources.size;
    },
    get: (id: string) => sources.get(id),
    has: (id: string) => sources.has(id),
    entries: () => sources.entries(),
    keys: () => sources.keys(),
    values: () => sources.values(),
    [Symbol.iterator]: () => sources[Symbol.iterator](),
    forEach(callback: (value: Source, key: string, map: ReadonlyMap<string, Source>) => void, thisArg?: unknown) {
      sources.forEach((value, key) => callback.call(thisArg, value, key, view));
    },
    [Symbol.toStringTag]: 'VerifiedAssetSources',
  });
  issuedSources.add(view);
  return view;
}

export function isVerifiedAssetSources(value: ReadonlyMap<string, Source> | undefined): boolean {
  return value !== undefined && issuedSources.has(value);
}
