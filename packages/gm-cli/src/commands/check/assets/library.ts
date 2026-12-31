import { join } from 'node:path';
import { stat } from 'node:fs/promises';

import { buildPackIndex, cardById, packOf, resolve as resolveCard, type ResolvedCard } from '@ogm/asset-cards';
import { collectionParts } from '@ogm/asset-cards/lock-entry';
import { isAtlasSpriteId } from '@ogm/asset-cards/lookup';
import type { LockEntry } from '@ogm/contracts';

import type { GmContext } from '../../../command.js';
import { requireAssetsRoot, resolveContainedPath } from '../../../context.js';
import { downloadsOf } from '../../../library-app/store.js';
import { entrySource } from '../../../resolve.js';
import type { Refusal } from '../../../rules.js';

export function isLibrarySource(id: string): boolean {
  return /^t[12]:/.test(id);
}

async function unavailableLibrary(root: string | null): Promise<boolean> {
  if (!root) return true;
  try {
    await stat(root);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
}

async function offlineAtlasCheck(root: string | null, entries: LockEntry[], skipFiles: boolean): Promise<boolean> {
  return skipFiles && entries.some((entry) => isAtlasSpriteId(entry.id)) && (await unavailableLibrary(root));
}

export function includeRefusal(
  refusal: Refusal,
  entry: LockEntry,
  { offlineAtlas, downloads }: { offlineAtlas: boolean; downloads?: string },
): boolean {
  /* Without the library here, the app looked the asset up when it wrote the entry. */
  if (downloads && refusal.rule === 'unknown-id' && entrySource(entry) === 'library') return false;
  return (
    !offlineAtlas || entrySource(entry) !== 'vendored' || !isAtlasSpriteId(entry.id) || refusal.rule !== 'unknown-id'
  );
}

export async function readAssetLibrary(
  ctx: GmContext,
  entries: LockEntry[],
  sourceIds: ReadonlySet<string>,
  checkingExport: boolean,
  skipFiles: boolean,
  artifact = false,
) {
  /* A finished build is only ever judged with the library itself. */
  const downloads = artifact || checkingExport ? undefined : downloadsOf(ctx);
  const directIds = entries.map((entry) => entry.id);
  const hasLibraryEntries = directIds.some((id) => !id.startsWith('t3:'));
  const needsLibraryFiles = entries.some((entry) => entrySource(entry) === 'library');
  const assetsRoot = needsLibraryFiles && !checkingExport && !downloads ? requireAssetsRoot(ctx) : ctx.assetsRoot;
  /* Only the relevant packs: the library-wide index can be stale and rebuilding it waits on a host lock (#2102). */
  const packIds = new Set([...directIds, ...sourceIds].map((id) => packOf(id) ?? ''));
  let unreadableLibrary = false;
  const readIndex = (packs: string[]) =>
    assetsRoot
      ? buildPackIndex(assetsRoot, packs, { includeInspiration: checkingExport }).catch((error: unknown) => {
          if (!checkingExport) throw error;
          unreadableLibrary = true;
          return null;
        })
      : null;
  const index = hasLibraryEntries || sourceIds.size > 0 ? await readIndex([...packIds]) : null;
  const collections = index?.collections ?? {};
  const blockedCollectionStatus = (card: ResolvedCard) => {
    const status = card.collection ? collections[card.collection]?.status : undefined;
    return status === 'quarantined' || status === 'rejected' ? status : undefined;
  };
  const byId = new Map((index?.cards ?? []).map((card) => [card.id, card]));
  const findCard = (id: string) => {
    try {
      const card = byId.get(id) ?? (assetsRoot && index ? cardById(assetsRoot, index, id) : undefined);
      if (card) byId.set(card.id, card);
      return card;
    } catch (error) {
      if (!checkingExport) throw error;
      unreadableLibrary = true;
      return undefined;
    }
  };
  const loadPack = async (pack: string | undefined) => {
    if (!pack || packIds.has(pack)) return;
    packIds.add(pack);
    const additional = await readIndex([pack]);
    if (!additional) return;
    Object.assign(collections, additional.collections);
    for (const card of additional.cards) byId.set(card.id, card);
  };
  const findExportCard = async (id: string, isSource = false) => {
    if (!isLibrarySource(id)) return undefined;
    await loadPack(packOf(id));
    // Older Pixabay lock IDs retain underscores that the card generator replaces with hyphens.
    const card =
      findCard(id) ??
      (isSource && id.startsWith('t1:pixabay-music-curated/') ? findCard(id.replaceAll('_', '-')) : undefined);
    if (!card?.collection) return card;
    if (!collections[card.collection]) await loadPack(packOf(card.collection));
    // An asset and its collection can come from different scoped index reads.
    return resolveCard(card, collections);
  };
  return {
    assetsRoot,
    downloads,
    collections,
    offlineAtlas: await offlineAtlasCheck(ctx.assetsRoot, entries, skipFiles),
    cachedCard: (id: string) => byId.get(id),
    findCard,
    findExportCard,
    blockedCollectionStatus,
    get unreadable() {
      return unreadableLibrary;
    },
  };
}

export async function currentSourceIds(assetsRoot: string, card: ResolvedCard): Promise<string[]> {
  const generated = card.generated;
  const sources = [
    ...(generated?.derived_from ?? []),
    ...(card.related ?? []).flatMap(({ rel, id }) => (rel === 'derived-from' ? [id] : [])),
  ];
  if (generated?.method !== '3d-render' || card.library_root !== `sets/${packOf(card.id)}`) {
    return sources;
  }

  // Older Sprite Forge cards omitted rights-bearing reference cards from their generated metadata.
  const { slug, version } = collectionParts(card.id);
  const extracted = await resolveContainedPath(assetsRoot, join(assetsRoot, 'sets', slug, version, 'extracted'));
  if (!extracted) throw new Error('missing sprite recipe directory');
  const { containedFile, readRecipe } = await import('../../../sprite-forge.js');
  const recipe = await readRecipe(await containedFile(extracted, generated.recipe.path));
  const primary = card.source?.files.find((file) => file.role === 'primary');
  if (
    card.id !== `t1:${recipe.set}/${recipe.slug}@${recipe.version}` ||
    primary?.path !== `${recipe.slug}/${recipe.output}` ||
    primary.sha256 !== `sha256:${recipe.output_sha256}`
  ) {
    throw new Error('sprite recipe does not match card');
  }
  return [...new Set([...sources, ...recipe.derived_from, ...recipe.reference_card_ids])];
}
