import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { z } from 'zod';

import { collectionParts } from './lock-entry.js';
import { packOf } from './families.js';
import { cardSource, loadVerifiedCard, type IndexCache, type Source } from './verified-sources.js';
import type { CardIndex, ResolvedCard } from './types.js';

/** A verified card source with the sha256 of each card file, so a receipt's input pin can be checked. */
export type PinnedSource = Source & {
  readonly primary: string | undefined;
  readonly files: ReadonlyArray<{ readonly path: string; readonly sha256: string }>;
};

const MAX_SOURCES = 256;
const MAX_RECIPE_BYTES = 1024 * 1024;
const recipeLineage = z.looseObject({
  schema: z.literal('ogm.sprite-recipe/1'),
  set: z.string(),
  slug: z.string(),
  version: z.string(),
  output: z.string(),
  output_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  derived_from: z.array(z.string().min(1)),
  reference_card_ids: z.array(z.string().min(1)),
});

export async function readBounded(root: string, path: string): Promise<string> {
  const base = await realpath(root);
  const target = await realpath(resolve(base, path));
  if (!target.startsWith(`${base}${sep}`)) throw new Error(`file escapes recipe directory: ${path}`);
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_RECIPE_BYTES) throw new Error('recipe is not a bounded regular file');
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}

/**
 * A Sprite Forge 3D render can use rights-bearing references its card omits. Its lineage counts only when the recipe
 * beside it names this card and its output bytes; the recipe's sources and references then join the card's ancestors.
 */
async function recipeAncestors(root: string, card: ResolvedCard): Promise<string[] | undefined> {
  const generated = card.generated;
  if (generated?.method !== '3d-render') return [];
  if (card.library_root !== `sets/${packOf(card.id)}`) return undefined;
  try {
    const { slug, version } = collectionParts(card.id);
    const extracted = join(root, 'sets', slug, version, 'extracted');
    const recipe = recipeLineage.parse(JSON.parse(await readBounded(extracted, generated.recipe.path)));
    const primary = card.source?.files.find((file) => file.role === 'primary');
    if (
      card.id !== `t1:${recipe.set}/${recipe.slug}@${recipe.version}` ||
      primary?.path !== `${recipe.slug}/${recipe.output}` ||
      primary.sha256 !== `sha256:${recipe.output_sha256}`
    ) {
      return undefined;
    }
    return [...recipe.derived_from, ...recipe.reference_card_ids];
  } catch {
    return undefined;
  }
}

/** A promoted agent-made card (#3220) counts as a source only while its catalogue record still passes reuse. */
async function withdrawnPromotion(
  root: string,
  card: ResolvedCard,
  index: CardIndex,
  visiting: ReadonlySet<string>,
): Promise<boolean> {
  if (card.generated?.method !== 'receipt') return false;
  const collection = card.collection ? index.collections[card.collection] : undefined;
  const primary = card.source?.files.find((file) => file.role === 'primary')?.sha256.replace(/^sha256:/, '');
  if (!collection || !primary) return true;
  const { catalogueReuseRefusal } = await import('./catalogue-reuse.js');
  return (await catalogueReuseRefusal(root, card, collection, primary, visiting)) !== undefined;
}

/**
 * Resolve receipt inputs from the host library's current cards, with their file pins and every recorded ancestor.
 * An id the library cannot verify, including a 3D render whose recipe lineage does not check out, is left out, so the
 * verifier reports it as unknown. Reads stop after a fixed number of sources.
 */
export async function verifiedProvenanceSources(
  root: string,
  ids: Iterable<string>,
  visiting: ReadonlySet<string> = new Set(),
): Promise<ReadonlyMap<string, PinnedSource>> {
  const indexes: IndexCache = new Map();
  const sources = new Map<string, PinnedSource>();
  const seen = new Set<string>();
  const pending = [...ids];
  while (pending.length && seen.size < MAX_SOURCES) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const verified = await loadVerifiedCard(root, indexes, id);
    if (!verified) continue;
    const ancestors = await recipeAncestors(root, verified.card);
    if (!ancestors || (await withdrawnPromotion(root, verified.card, verified.index, visiting))) continue;
    const files = (verified.card.source?.files ?? []).map((file) => ({
      path: file.path,
      sha256: file.sha256.replace(/^sha256:/, ''),
    }));
    const primary = verified.card.source?.files.find((file) => file.role === 'primary')?.path ?? files[0]?.path;
    const source = { ...cardSource(verified.card, verified.index, ancestors), primary, files };
    sources.set(id, Object.freeze(source));
    pending.push(...(source.derived_from ?? []));
  }
  return sources;
}
