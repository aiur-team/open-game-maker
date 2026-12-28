import {
  cardById,
  isAtlasSpriteId,
  toCatalogAsset,
  type CatalogAsset,
  type CatalogIndex,
  type UsedInEntry,
} from '@ogm/asset-cards';
import type { Context } from 'hono';

import { actorFromPrincipal } from '../accounts/actor.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { listGames } from '../games/games.js';
import type { CatalogSource } from './cache.js';

export type ListedUsage = <T extends { usedIn: UsedInEntry[] }>(asset: T) => T;

/** Where an asset is used, in the games of this person's own list. Admins and QA read every game. */
export function listedUsage(c: Context<ApiBindings>): ListedUsage {
  const principal = requirePrincipal(c, ['user']);
  const all = principal.platformRole === 'admin' || principal.platformRole === 'qa';
  let games: Set<string | null> | undefined;
  return (asset) => {
    if (all || asset.usedIn.length === 0) return asset;
    const listed = (games ??= new Set(
      listGames(c.get('deps').db, actorFromPrincipal(principal)).map(({ slug }) => slug),
    ));
    return { ...asset, usedIn: asset.usedIn.filter(({ game }) => listed.has(game)) };
  };
}

type PackUsage = { all: Set<string>; authored: Set<string> };
const cached = new WeakMap<CatalogIndex, { source: CatalogIndex['usedIn']; packs: Map<string, PackUsage> }>();

/** Count distinct games across the requested usable packs, including lazily indexed atlas sprites. */
export function catalogueUsageCount(
  index: CatalogSource,
  packIds: ReadonlySet<string>,
  allowAiGenerated: boolean,
): number {
  let entry = cached.get(index);
  if (!entry || entry.source !== index.usedIn) {
    entry = { source: index.usedIn, packs: indexUsage(index) };
    cached.set(index, entry);
  }
  const usage = entry.packs;
  const games = new Set<string>();
  for (const id of packIds) {
    const pack = usage.get(id);
    if (pack) for (const game of allowAiGenerated ? pack.all : pack.authored) games.add(game);
  }
  return games.size;
}

function indexUsage(index: CatalogSource): Map<string, PackUsage> {
  const usage = new Map<string, PackUsage>();
  const add = (asset: CatalogAsset) => {
    if (asset.cardType === 'collection' || !asset.usedIn.length || !asset.rights.uses.includes('in-game')) return;
    const pack = usage.get(asset.pack.id) ?? { all: new Set<string>(), authored: new Set<string>() };
    for (const place of asset.usedIn) {
      pack.all.add(place.game);
      if (!asset.aiGenerated) pack.authored.add(place.game);
    }
    usage.set(asset.pack.id, pack);
  };
  if (index.snapshot) {
    for (const id of index.usedIn?.keys() ?? []) {
      const asset = index.snapshot.asset(id);
      if (asset) add(asset);
    }
  } else {
    for (const asset of index.assets) add(asset);
  }
  const atlasPack = index.packs.find((pack) => pack.id === 'angais-pixel-art-atlas');
  if (index.atlas && atlasPack) {
    for (const [id, usedIn] of index.usedIn ?? []) {
      if (!isAtlasSpriteId(id)) continue;
      const card = cardById(index.atlas.root, index.atlas.cards, id);
      const collection = card?.collection ? index.atlas.cards.collections[card.collection] : undefined;
      if (
        !card ||
        card.status === 'quarantined' ||
        card.status === 'rejected' ||
        collection?.status === 'quarantined' ||
        collection?.status === 'rejected'
      )
        continue;
      add({ ...toCatalogAsset(card, 'sprite', atlasPack, collection), usedIn });
    }
  }
  return usage;
}
