import type { CatalogAsset } from './catalog.js';
import { setFor } from './families.js';
import { classifyTaxonomy, type TaxonomyEvidence } from './taxonomy.js';
import { taxonomyCardContext, taxonomyCardView } from './taxonomy-card.js';
import { smallscaleintCardContent } from './smallscaleint-content.js';
import type { ResolvedCard } from './types.js';

// Keep only the facts lost by the catalogue projection, not whole cards or per-file media.
const evidence = new WeakMap<CatalogAsset, Partial<TaxonomyEvidence>>();
const audioHashes = new WeakMap<CatalogAsset, string>();

export function catalogTaxonomyEvidence(asset: CatalogAsset): Partial<TaxonomyEvidence> | undefined {
  return evidence.get(asset);
}

/** Preserve validated facts from a legacy card that cannot pass the current complete schema. */
export function rememberRecoveredTaxonomy(asset: CatalogAsset, facts: Partial<TaxonomyEvidence>, sourceHash?: string) {
  evidence.set(asset, facts);
  if (sourceHash) audioHashes.set(asset, sourceHash);
}

export function rememberCatalogTaxonomy(asset: CatalogAsset, card: ResolvedCard, collection?: ResolvedCard): void {
  const content = smallscaleintCardContent(asset.pack.id, card);
  if (card.kind === 'audio') {
    const sourceHash = card.source?.files.find((file) => file.role === 'primary')?.sha256;
    if (sourceHash) audioHashes.set(asset, sourceHash);
  }
  const facts: Partial<TaxonomyEvidence> = {};
  if (content) facts.subkind = content;
  const { styleFamily, pov } = taxonomyCardContext(card, collection);
  if (styleFamily && (styleFamily === 'isometric-2d' || styleFamily !== asset.style)) facts.styleFamily = styleFamily;
  else if (!styleFamily && asset.style === 'isometric-2d') facts.styleFamily = null;
  if (card.kind === 'audio' && (card.subkind === 'ambience' || card.subkind?.startsWith('ambience/'))) {
    facts.kind = card.kind;
    facts.subkind = card.subkind;
  }
  if (card.resolved.set) facts.set = card.resolved.set;
  if (card.image?.pixel_art && asset.style !== 'pixel-art') facts.pixelArt = true;
  const drawnView = taxonomyCardView(card, asset.pack.id, collection);
  if (drawnView) facts.drawnView = drawnView;
  if ((card.kind === 'model' || card.kind === 'anim' || styleFamily === 'isometric-2d') && pov.length) facts.pov = pov;
  if (card.kind === 'audio' && card.describe?.moods?.length) facts.moods = card.describe.moods;
  if (card.describe?.objects?.length) facts.subjects = card.describe.objects;
  const keywords: readonly string[] | undefined = card.describe?.keywords;
  if (keywords?.includes('hd-rendered')) facts.keywords = ['hd-rendered'];
  if (card.describe?.roles?.some((role) => role === 'hero' || role === 'npc')) facts.roles = card.describe.roles;
  if (Object.keys(facts).length) evidence.set(asset, facts);
}

export function catalogAudioSourceHash(asset: CatalogAsset): string | undefined {
  return audioHashes.get(asset);
}

/** Recover item facts and use curated pack membership only where no item set was supplied. */
export function catalogTaxonomy(asset: CatalogAsset, packSets?: ReadonlyMap<string, string>) {
  const packSet = packSets ? packSets.get(asset.pack.id) : setFor(asset.pack.id)?.id;
  const item = evidence.get(asset);
  return classifyTaxonomy({
    id: asset.id,
    pack: asset.pack.id,
    kind: item?.kind ?? asset.kind ?? '',
    subkind: item?.subkind ?? asset.type,
    styleFamily: item && 'styleFamily' in item ? item.styleFamily : (asset.style ?? undefined),
    set: item?.set ?? packSet,
    pixelArt: item?.pixelArt,
    drawnView: item?.drawnView,
    pov: item?.pov,
    genres: item?.genres ?? asset.genres,
    moods: item?.moods,
    keywords: item?.keywords,
    subjects: item?.subjects ?? [],
    roles: item?.roles,
    license: asset.license,
  });
}
