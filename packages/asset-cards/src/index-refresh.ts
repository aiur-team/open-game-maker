import { relative } from 'node:path';

import type { AssetCard } from '@ogm/contracts';

import { packFacts, parseCardFiles } from './build.js';
import { buildInfo, type BuildInfo, type CardSource } from './id-index.js';
import { CARD_INDEX_VERSION } from './index-constants.js';
import type { LibraryStamps } from './index-stamps.js';
import { resolve } from './resolve.js';
import type { SoundSetCard } from './sound-set.js';
import type { CardIndex, IndexError, ResolvedCard } from './types.js';

type Pack = {
  cards: ResolvedCard[];
  sources: CardSource[];
  readErrors: IndexError[];
  resolveErrors: IndexError[];
  soundSets: SoundSetCard[];
  vocab: string;
  refs: string[];
};

function emptyPack(): Pack {
  return { cards: [], sources: [], readErrors: [], resolveErrors: [], soundSets: [], vocab: '', refs: [] };
}

/** The previous index split back into its packs, using the sidecar's attribution. */
function previousPacks(index: CardIndex, info: BuildInfo): Map<string, Pack> | undefined {
  if (
    info.sources.length !== index.cards.length ||
    info.errorPacks.length !== index.errors.length ||
    info.soundSetPacks.length !== index.soundSets.length
  )
    return undefined;
  const packs = new Map<string, Pack>();
  const pack = (key: string) => {
    if (!packs.has(key)) packs.set(key, emptyPack());
    return packs.get(key)!;
  };
  for (const [key, facts] of Object.entries(info.packs)) Object.assign(pack(key), facts);
  for (const [at, card] of index.cards.entries()) {
    if (!card.library_root) return undefined;
    pack(card.library_root).cards.push(card);
    pack(card.library_root).sources.push(info.sources[at]!);
  }
  for (const [at, error] of index.errors.entries()) {
    const key = info.errorPacks[at]!;
    // A read error names its file; a resolve error names its card id.
    if (error.path.startsWith(`${key}/`)) pack(key).readErrors.push(error);
    else pack(key).resolveErrors.push(error);
  }
  for (const [at, soundSet] of index.soundSets.entries()) pack(info.soundSetPacks[at]!).soundSets.push(soundSet);
  return packs;
}

function stripResolved(card: ResolvedCard): AssetCard {
  const raw: Partial<ResolvedCard> = { ...card };
  delete raw.resolved;
  delete raw.library_root;
  return raw as AssetCard;
}

/**
 * Rebuild only the packs in `changed`, reusing every other pack's cards, errors and sound sets from the previous
 * index. Packs whose cards reference a collection defined in a changed pack are re-read too, so the result equals a
 * full `buildIndex`. Undefined when the previous index cannot be split safely; the caller then builds in full.
 */
export async function refreshIndex(
  root: string,
  previous: CardIndex,
  info: BuildInfo,
  groups: Array<[string, string[]]>,
  changed: readonly string[],
  stamps: LibraryStamps,
): Promise<CardIndex | undefined> {
  const before = previousPacks(previous, info);
  if (!before) return undefined;
  const files = new Map(groups);
  const reread = new Set(changed);
  const touched = new Set<string>();
  const read = new Map<string, Awaited<ReturnType<typeof parseCardFiles>>>();
  const readPack = async (key: string) => {
    const parsed = await parseCardFiles(root, files.get(key) ?? []);
    read.set(key, parsed);
    for (const card of parsed.valid) if (card.card_type === 'collection') touched.add(card.id);
  };
  for (const key of reread) {
    const old = before.get(key);
    for (const card of old?.cards ?? []) if (card.card_type === 'collection') touched.add(card.id);
    for (const error of old?.resolveErrors ?? []) touched.add(error.path);
    await readPack(key);
  }
  for (const [key, pack] of before) {
    if (!reread.has(key) && pack.refs.some((id) => touched.has(id))) {
      reread.add(key);
      await readPack(key);
    }
  }
  // A collection that failed to resolve is missing from the previous index, so its raw card cannot be recovered.
  const unresolved = new Set(
    [...before].filter(([key]) => !reread.has(key)).flatMap(([, pack]) => pack.resolveErrors.map((e) => e.path)),
  );
  const needed = [...read.values()].flatMap((parsed) => parsed.valid.map((card) => card.collection));
  if (needed.some((id) => id !== undefined && unresolved.has(id))) return undefined;

  const order = groups.map(([key]) => key);
  const raw: Record<string, AssetCard> = {};
  for (const key of order) {
    const parsed = read.get(key);
    if (parsed) {
      for (const card of parsed.valid) if (card.card_type === 'collection') raw[card.id] = card;
    } else {
      for (const card of before.get(key)?.cards ?? [])
        if (card.card_type === 'collection') raw[card.id] = stripResolved(card);
    }
  }

  const after = new Map<string, Pack>();
  let processed = 0;
  for (const key of order) {
    const parsed = read.get(key);
    if (!parsed) {
      after.set(key, before.get(key) ?? emptyPack());
      continue;
    }
    const pack: Pack = { ...emptyPack(), ...packFacts(parsed)[key], readErrors: parsed.errors };
    pack.soundSets = parsed.soundSets;
    for (const card of parsed.valid) {
      if (++processed % 128 === 0) await new Promise<void>((next) => setImmediate(next));
      try {
        pack.cards.push({ ...resolve(card, raw), library_root: parsed.roots.get(card) });
        pack.sources.push(parsed.sources.get(card)!);
      } catch (error) {
        pack.resolveErrors.push({ path: card.id, errors: [error instanceof Error ? error.message : String(error)] });
      }
    }
    after.set(key, pack);
  }

  const packs = order.map((key) => [key, after.get(key)!] as const);
  const cards = packs.flatMap(([, pack]) => pack.cards);
  const collections: Record<string, ResolvedCard> = {};
  for (const card of cards) if (card.card_type === 'collection') collections[card.id] = card;
  const index: CardIndex = {
    version: CARD_INDEX_VERSION,
    built: new Date().toISOString(),
    vocab: packs.reduce((newest, [, pack]) => (pack.vocab > newest ? pack.vocab : newest), ''),
    cards,
    collections,
    soundSets: packs.flatMap(([, pack]) => pack.soundSets),
    errors: [...packs.flatMap(([, pack]) => pack.readErrors), ...packs.flatMap(([, pack]) => pack.resolveErrors)],
    inputs: groups.flatMap(([, list]) => list.map((file) => relative(root, file))),
  };
  buildInfo.set(index, {
    stamps,
    packs: Object.fromEntries(
      packs
        .filter(([, pack]) => pack.vocab || pack.refs.length)
        .map(([key, pack]) => [key, { vocab: pack.vocab, refs: pack.refs }]),
    ),
    sources: packs.flatMap(([, pack]) => pack.sources),
    errorPacks: [
      ...packs.flatMap(([key, pack]) => pack.readErrors.map(() => key)),
      ...packs.flatMap(([key, pack]) => pack.resolveErrors.map(() => key)),
    ],
    soundSetPacks: packs.flatMap(([key, pack]) => pack.soundSets.map(() => key)),
  });
  return index;
}
