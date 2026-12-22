import type { LockEntry } from '@ogm/contracts';

import { packCardFiles } from './build.js';
import { cardById } from './atlas.js';
import { packOf } from './families.js';
import { findCards, type FindCards } from './find-cards.js';
import { rightsForCard } from './lock-entry.js';
import type { CardIndex, ResolvedCard } from './types.js';

export type Source = Pick<LockEntry, 'id' | 'license' | 'rights' | 'derived_from' | 'meta'>;
const issuedSources = new WeakSet<object>();

export type IndexCache = Map<string, Promise<FindCards>>;

/** The current card for a t1/t2 id when it and its collection are valid, unique and not quarantined or rejected. */
export async function loadVerifiedCard(
  root: string,
  indexes: IndexCache,
  id: string,
): Promise<{ card: ResolvedCard; index: CardIndex } | undefined> {
  const pack = packOf(id);
  if (!pack || !/^t[12]:/.test(id)) return undefined;
  let load = indexes.get(pack);
  if (!load) {
    load = packCardFiles(root, [pack]).then((files) => findCards(root, files));
    indexes.set(pack, load);
  }
  const index = await (await load)([id]);
  const matches = index.cards.filter((card) => card.id === id);
  if (matches.length > 1) return undefined;
  const card = matches[0] ?? cardById(root, index, id);
  if (!card || card.card_type !== 'asset' || card.status === 'quarantined' || card.status === 'rejected') return;
  const collection = card.collection ? index.collections[card.collection] : undefined;
  if (card.collection && (!collection || collection.status === 'quarantined' || collection.status === 'rejected')) {
    return undefined;
  }
  if (card.collection) {
    const parents = index.cards.filter(
      (candidate) => candidate.card_type === 'collection' && candidate.id === card.collection,
    );
    if (parents.length !== 1 || parents[0]?.library_root !== card.library_root) return undefined;
  }
  return { card, index };
}

/** The source view of a verified card, with its recorded ancestors. */
export function cardSource(card: ResolvedCard, index: CardIndex, extraAncestors: readonly string[] = []): Source {
  const derived_from = [
    ...new Set([
      ...(card.generated?.derived_from ?? []),
      ...(card.related ?? []).flatMap(({ rel, id: source }) => (rel === 'derived-from' ? [source] : [])),
      ...extraAncestors,
    ]),
  ];
  return {
    id: card.id,
    license: card.resolved.license,
    rights: rightsForCard(card, index.collections),
    ...(derived_from.length ? { derived_from } : {}),
  };
}

/** Resolve source rights from current validated cards, including their recorded ancestors. */
export async function verifiedAssetSources(root: string, ids: Iterable<string>): Promise<ReadonlyMap<string, Source>> {
  const indexes: IndexCache = new Map();
  const sources = new Map<string, Source>();
  const seen = new Set<string>();
  const pending = [...ids];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const verified = await loadVerifiedCard(root, indexes, id);
    if (!verified) continue;
    // Sprite Forge recipes can contain additional rights-bearing sources not recorded on the card.
    if (verified.card.generated?.method === '3d-render') continue;
    const source = cardSource(verified.card, verified.index);
    sources.set(id, source);
    pending.push(...(source.derived_from ?? []));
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
