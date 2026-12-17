import {
  browserCountOrder,
  browserMatches,
  browserPathForQuery,
  browserViews,
  isBrowserAudio,
  type BrowserCategory,
  type BrowserNode,
  type BrowserQuery,
} from './catalog-browser.js';
import { cooperativeSort } from './cooperative-sort.js';
import { prepareCatalogRanks } from './catalog-rank.js';
import { matchesCatalogRights, type CatalogRightsFilter } from './catalog-rights.js';
import { CATALOG_KINDS, catalogKind, sourceFileKind, type CatalogKind } from './catalog-kind.js';
import { ATLAS_COLLECTION_ID, ATLAS_PACK, isAtlasSpriteId, searchAtlasPage } from './atlas.js';
import { catalogMedia, catalogMediaRefs, type CatalogMedia } from './catalog-media.js';
import { clipMedia } from './catalog-clip-media.js';
import { sourceMedia } from './catalog-source-media.js';
import { randomUUID } from 'node:crypto';
import { catalogStyle, generatedSets, rememberCatalogTaxonomy, searchableStatus, sourceTop } from './catalog-state.js';

import { assetScopeMatcher, scopeHasWholePack, type AssetScopePack, type ResolvedAssetScope } from '@ogm/contracts';

import {
  CatalogCursorExpired,
  catalogCursorScope,
  decodeCatalogCursor,
  encodeCatalogCursor,
} from './catalog-cursor.js';
import { catalogRank, compareCatalogRank, rankCatalogMatches, type CatalogRank } from './catalog-ranking.js';
import { atlasRow } from './catalog-ids.js';
import type { RecoveredMedia } from './catalog-recover.js';
import { packOf, setFor } from './families.js';
import { loadPackTags, tagsOfPack } from './pack-tags.js';
import {
  kindsOf,
  prepareSearchRank,
  statusAllowed,
  toolFitsFamily,
  toolWords,
  type PreparedSearchRank,
} from './search.js';
import type { CardIndex, ResolvedCard, Rights } from './types.js';
import type { UsedInEntry } from './used-in.js';

export type CatalogPackInput = {
  id: string;
  vendor?: string;
  title?: string;
  license?: string;
  store_url?: string;
  card?: string | null;
  version?: string;
  category?: string | null;
  asset_cards?: number;
  /** Scope tags from the pack card (#2382); `artist` falls back to the vendor. */
  artist?: string;
  styles?: string[];
  subpacks?: string[];
};
export type CatalogPack = {
  id: string;
  vendor: string;
  title: string;
  storeUrl: string | null;
  counts: Partial<Record<CatalogKind, number>>;
  license: string;
  rights: (Omit<Rights, 'uses'> & { uses: string[]; attribution: string | null }) | null;
  aiGenerated: boolean;
  /** Cross-style use tags curation gave the pack (`data/pack-tags.json`), e.g. `use:tabletop`. */
  tags: string[];
} & Omit<AssetScopePack, 'id'>;
export type CatalogAsset = {
  id: string;
  title: string;
  kind: CatalogKind | null;
  cardType?: 'collection';
  /** This catalogue-only entry has no validated asset card in the card index and cannot be locked into a build. */
  unindexed?: true;
  kinds?: CatalogKind[];
  pack: Pick<CatalogPack, 'id' | 'vendor' | 'title' | 'storeUrl'>;
  license: string;
  rights: Omit<Rights, 'uses'> & { uses: string[]; attribution: string | null };
  aiGenerated: boolean;
  style: string | null;
  povFit?: string[];
  /** Tool-compatible style families when the card declares them; `style` remains its scalar catalogue family. */
  toolStyles?: string[];
  /** The card's narrower type (character, prop, building; ui, loop for audio), when it has one. */
  type?: string;
  tags: string[];
  /** Music genres from the card's `describe.genre` (audio cards only). */
  genres?: string[];
  previews: CatalogMedia;
  usedIn: UsedInEntry[];
  clips: { name: string; duration_s: number; loop?: boolean; thumb?: string; canonical?: string }[];
  rigId?: string;
  targetRigId?: string;
  mannequin?: boolean;
  durationSeconds?: number;
  sourceResources?: { path: string; url: string }[];
  sprite?: {
    sheet: { frame_w: number; frame_h: number; cols: number; rows: number; spacing_px?: number; margin_px?: number };
    animations: { name: string; frames: number[]; fps?: number }[];
  };
  font?: ResolvedCard['font'];
};
export type CatalogIndex = {
  assets: CatalogAsset[];
  packs: CatalogPack[];
  catalogPackCount: number;
  recovered: Map<string, RecoveredMedia>;
  /** Tool files considered by recovery, including cards currently excluded from search. */
  toolRecoveryInputs: string[];
  collectionStyles: Map<string, string>;
  uncardedRoots: string[];
  atlas?: { root: string; cards: CardIndex };
  /** Asset id → the places games use it, from the saved used-in index; atlas rows are filled from it per page. */
  usedIn?: Map<string, UsedInEntry[]>;
  /** Changes on every rebuild, so a cursor from an older projection asks the caller to restart. */
  generation: string;
};

/** Keep public store pages while dropping credentials, tracking parameters and fragments. */
export function safeStoreUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

const scopeSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');

/** A pack's artist, styles and sub-packs for game asset scopes (#2382): card tags first, then vendor and style set. */
export function scopeTags(input: Pick<CatalogPackInput, 'id' | 'vendor' | 'artist' | 'styles' | 'subpacks'>) {
  const artist = scopeSlug(input.artist ?? input.vendor ?? '');
  const set = setFor(input.id)?.id;
  return {
    artist: artist || null,
    styles: [...new Set([...(set ? [set] : []), ...(input.styles ?? []).map(scopeSlug).filter(Boolean)])].sort(),
    subpacks: [...new Set(input.subpacks ?? [])].filter((id) => id.startsWith(`${input.id}/`)).sort(),
  } satisfies Omit<AssetScopePack, 'id'>;
}

/** Project the authoritative card index and pack catalogue without copying source assets. */
function* buildCatalogSteps(
  index: CardIndex,
  inputs: readonly CatalogPackInput[],
  ranks?: WeakMap<ResolvedCard, PreparedSearchRank>,
): Generator<void, CatalogIndex> {
  const packs = new Map<string, CatalogPack>();
  for (const input of inputs)
    packs.set(input.id, {
      id: input.id,
      vendor: input.vendor ?? '',
      title: input.title ?? input.id,
      storeUrl: safeStoreUrl(input.store_url),
      counts: {},
      license: input.license ?? 'NOASSERTION',
      rights: null,
      aiGenerated: false,
      tags: tagsOfPack(input.id),
      ...scopeTags(input),
    });
  // Map inspiration collections live beside packs and are indexed by `gm maps`.
  for (const card of Object.values(index.collections)) {
    if (!card.library_root?.startsWith('inspiration/')) continue;
    const id = packOf(card.id);
    if (!id || packs.has(id)) continue;
    packs.set(id, {
      id,
      vendor: card.collection_info?.vendor ?? '',
      title: card.title,
      storeUrl: null,
      counts: {},
      license: card.resolved.license,
      rights: null,
      aiGenerated: false,
      tags: tagsOfPack(id),
      ...scopeTags({ id, vendor: card.collection_info?.vendor }),
    });
  }
  // Sprite Forge output lives in its own `*-generated` packs, which the vendor catalogue never lists.
  let processed = 0;
  for (const card of index.cards) {
    if (++processed % 128 === 0) yield;
    const id = card.generated ? packOf(card.id) : undefined;
    if (!id || packs.has(id)) continue;
    packs.set(id, {
      id,
      vendor: '',
      title: id,
      storeUrl: null,
      counts: {},
      license: card.resolved.license,
      rights: null,
      aiGenerated: false,
      tags: tagsOfPack(id),
      ...scopeTags({ id }),
    });
  }
  const assets: CatalogAsset[] = [];
  const recovered = new Map<string, RecoveredMedia>();
  const collectionStyles = new Map<string, string>();
  const animatedRigs = new Set<string>();
  for (const card of index.cards) {
    if (++processed % 128 === 0) yield;
    if (card.card_type === 'asset' && card.anim) animatedRigs.add(card.anim.target_rig_id);
  }
  for (const card of index.cards) {
    if (++processed % 128 === 0) yield;
    const packId = packOf(card.id);
    const pack = packId && packs.get(packId);
    if (!pack) continue;
    if (card.card_type === 'collection') {
      if (card.status === 'quarantined' || card.status === 'rejected') continue;
      pack.license = card.resolved.license;
      pack.rights = { ...card.resolved.rights, attribution: card.rights?.attribution ?? null };
      pack.aiGenerated = card.generation?.method === 'ai';
      const version = /@([^@/]+)$/.exec(card.id)?.[1];
      if (version && catalogStyle(card)) collectionStyles.set(`${pack.id}\0${version}`, catalogStyle(card)!);
      addCatalogCounts(pack, card.collection_info?.counts ?? {});
      const kinds = [
        ...new Set(
          Object.keys(card.collection_info?.counts ?? {})
            .map((key) => catalogKind(key))
            .filter((kind): kind is CatalogKind => !!kind),
        ),
      ];
      {
        const entry = toCatalogAsset(
          card,
          kinds[0] ?? null,
          { id: pack.id, vendor: pack.vendor, title: pack.title, storeUrl: pack.storeUrl },
          card,
        );
        entry.cardType = 'collection';
        entry.kinds = kinds;
        delete entry.previews.source;
        collectionKinds.set(entry, new Set(kinds));
        collectionAllowedKinds.set(
          entry,
          new Set(
            Object.keys(card.collection_info?.counts ?? {})
              .filter((key) => statusAllowed(key.split('/')[0], card.status))
              .map((key) => catalogKind(key))
              .filter((kind): kind is CatalogKind => !!kind),
          ),
        );
        rankDocuments.set(entry, ranks?.get(card) ?? prepareSearchRank(card, animatedRigs));
        assets.push(entry);
        recovered.set(card.id, { rights: card.resolved.rights, previews: card.previews ?? {} });
      }
      continue;
    }
    const primaryFile = card.source?.files.find((file) => file.role === 'primary');
    const sourceOnly = card.provenance?.['*']?.tool === 'limezu-source-cards@0.1';
    const kind =
      (sourceOnly && primaryFile ? sourceFileKind(primaryFile.path, pack) : undefined) ??
      catalogKind(card.kind ?? '', card.subkind);
    const collection = card.collection ? index.collections[card.collection] : undefined;
    if (
      !kind ||
      card.status === 'quarantined' ||
      card.status === 'rejected' ||
      collection?.status === 'quarantined' ||
      collection?.status === 'rejected'
    )
      continue;
    const packInfo = { id: pack.id, vendor: pack.vendor, title: pack.title, storeUrl: pack.storeUrl };
    const asset = toCatalogAsset(card, kind, packInfo, collection);
    rankDocuments.set(asset, ranks?.get(card) ?? prepareSearchRank(card, animatedRigs));
    assets.push(asset);
    const version = /@([^@/]+)$/.exec(card.id)?.[1];
    const primary = card.source?.files.find((file) => file.role === 'primary');
    const sourcePath =
      version &&
      version !== '.' &&
      version !== '..' &&
      primary &&
      !primary.path.startsWith('/') &&
      !primary.path.split(/[\\/]/).includes('..')
        ? `${sourceTop(card, pack.id)}/${pack.id}/${version}/extracted/${primary.path}`
        : undefined;
    const sourcePreview =
      sourceOnly && sourcePath && !card.previews?.thumb && card.resolved.rights.uses.includes('in-game')
        ? { thumb: sourcePath }
        : {};
    if (sourcePreview.thumb) asset.previews = { ...asset.previews, ...catalogMediaRefs(card.id, sourcePreview, true) };
    const clipPreviews = clipMedia(
      card.id,
      pack.id,
      card.anim?.clips ?? card.rig?.clips ?? [],
      card.resolved.rights.uses,
      sourcePath,
    );
    asset.clips = clipPreviews.clips;
    const sourceResources = sourceMedia(card.id, sourcePath, card.source?.files ?? [], card.resolved.rights.uses);
    if (sourceResources.resources.length) asset.sourceResources = sourceResources.resources;
    recovered.set(card.id, {
      rights: card.resolved.rights,
      previews: { ...card.previews, ...sourcePreview },
      sourcePath,
      clipThumbs: clipPreviews.paths,
      sourceFiles: sourceResources.paths,
    });
  }
  const result = {
    packs: [...packs.values()].sort((a, b) => a.id.localeCompare(b.id)),
    assets,
    recovered,
    toolRecoveryInputs: [],
    collectionStyles,
    catalogPackCount: inputs.length,
    uncardedRoots: [],
    generation: randomUUID(),
  };
  yield* floorCatalogPackCountSteps(result);
  return result;
}

export function buildCatalog(index: CardIndex, inputs: readonly CatalogPackInput[]): CatalogIndex {
  const steps = buildCatalogSteps(index, inputs);
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

/** Keep the API responsive while preparing a large catalogue. */
export async function buildCatalogAsync(
  index: CardIndex,
  inputs: readonly CatalogPackInput[],
  offloadRanks = true,
): Promise<CatalogIndex> {
  const ranks = offloadRanks ? await prepareCatalogRanks(index) : undefined;
  const steps = buildCatalogSteps(index, inputs, ranks);
  let next = steps.next();
  while (!next.done) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    next = steps.next();
  }
  return next.value;
}

/** Keep collection summaries while ensuring every projected individual asset appears in its pack totals. */
function* floorCatalogPackCountSteps(catalogue: CatalogIndex): Generator<void, void> {
  const packs = new Map(catalogue.packs.map((pack) => [pack.id, pack]));
  const projected = new Map<string, Partial<Record<CatalogKind, number>>>();
  let processed = 0;
  for (const asset of catalogue.assets) {
    if (++processed % 128 === 0) yield;
    if (asset.cardType === 'collection' || !asset.kind) continue;
    const counts = projected.get(asset.pack.id) ?? {};
    counts[asset.kind] = (counts[asset.kind] ?? 0) + 1;
    projected.set(asset.pack.id, counts);
  }
  for (const [id, counts] of projected) {
    const pack = packs.get(id);
    if (!pack) continue;
    for (const [kind, count] of Object.entries(counts)) {
      const key = kind as CatalogKind;
      pack.counts[key] = Math.max(pack.counts[key] ?? 0, count ?? 0);
    }
  }
}

export function floorCatalogPackCounts(catalogue: CatalogIndex): void {
  const steps = floorCatalogPackCountSteps(catalogue);
  while (!steps.next().done) {
    /* run synchronously for existing callers */
  }
}

export async function floorCatalogPackCountsAsync(catalogue: CatalogIndex): Promise<void> {
  const steps = floorCatalogPackCountSteps(catalogue);
  while (!steps.next().done) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Broad totals may include the detailed keys; count their remainder only once. */
export function addCatalogCounts(pack: CatalogPack, counts: Record<string, number | undefined>): void {
  for (const [key, count] of Object.entries(counts)) {
    if (count === undefined) continue;
    const kind = catalogKind(key);
    const children = Object.entries(counts).filter(
      ([other]) => other.startsWith(`${key}/`) && !other.slice(key.length + 1).includes('/'),
    );
    const remainder = Math.max(0, count - children.reduce((sum, [, childCount]) => sum + (childCount ?? 0), 0));
    if (kind) pack.counts[kind] = (pack.counts[kind] ?? 0) + remainder;
  }
}

export function toCatalogAsset(
  card: ResolvedCard,
  kind: CatalogKind | null,
  pack: CatalogAsset['pack'],
  collection: ResolvedCard | undefined,
): CatalogAsset {
  const previews = catalogMedia(card);
  if (isAtlasSpriteId(card.id)) previews.thumb = `/api/catalog/assets/${encodeURIComponent(card.id)}/media/thumb`;
  const asset: CatalogAsset = {
    id: card.id,
    title: card.title,
    kind,
    pack,
    license: card.resolved.license,
    rights: { ...card.resolved.rights, attribution: (card.rights ?? collection?.rights)?.attribution ?? null },
    aiGenerated: card.generation?.method === 'ai',
    style: catalogStyle(card, collection),
    ...(card.resolved.pov_fit?.length ? { povFit: card.resolved.pov_fit } : {}),
    ...(card.kind === 'tool' && card.tool?.styles?.length ? { toolStyles: [...card.tool.styles] } : {}),
    ...(catalogType(card.kind, card.subkind) ? { type: catalogType(card.kind, card.subkind) } : {}),
    tags: [
      ...new Set([
        ...(card.describe?.objects ?? []),
        ...(card.describe?.keywords ?? []),
        ...(card.describe?.moods ?? []),
        ...(card.tool?.capabilities ?? []),
      ]),
    ],
    ...(card.kind === 'audio' && card.describe?.genre?.length ? { genres: [...new Set(card.describe.genre)] } : {}),
    previews,
    usedIn: [],
    ...(card.font ? { font: card.font } : {}),
    clips: [...(card.anim?.clips ?? card.rig?.clips ?? [])].map(({ name, duration_s, loop }) => ({
      name,
      duration_s,
      ...(loop === undefined ? {} : { loop }),
    })),
    ...(card.rig?.rig_id ? { rigId: card.rig.rig_id } : {}),
    ...(card.anim?.target_rig_id ? { targetRigId: card.anim.target_rig_id } : {}),
    ...(card.audio?.duration_s === undefined ? {} : { durationSeconds: card.audio.duration_s }),
    ...(card.sprite?.sheet
      ? {
          sprite: {
            sheet: { ...card.sprite.sheet },
            animations: (card.sprite.animations ?? []).map(({ name, frames, fps }) => ({
              name,
              frames,
              ...(fps === undefined ? {} : { fps }),
            })),
          },
        }
      : {}),
  };
  rememberCatalogTaxonomy(asset, card, collection);
  if (card.generated && card.resolved.set) generatedSets.set(asset, card.resolved.set);
  if (card.card_type === 'asset' && card.kind === 'tool') toolStyles.set(asset, card.tool?.styles ?? []);
  const describe = card.describe;
  extraSearchText.set(
    asset,
    [
      describe?.description,
      ...(describe?.hints ?? []),
      ...(describe?.roles ?? []),
      ...(describe?.genre ?? []),
      ...(describe?.instruments ?? []),
      describe?.world,
      ...(card.resolved.environments ?? []),
      ...(card.resolved.settings ?? []),
      card.kind,
      card.subkind,
      card.font?.family,
      card.font?.style,
      ...(card.font?.categories ?? []),
      ...(card.source?.files ?? []).map((file) => file.path),
      ...(card.sprite?.animations ?? []).map((animation) => animation.name),
      ...(card.rig?.clips ?? []).flatMap((clip) => [clip.name, clip.canonical]),
      ...(card.anim?.clips ?? []).flatMap((clip) => [clip.name, clip.canonical]),
      ...toolWords(card),
    ].join(' '),
  );
  const kinds = kindsOf(card);
  searchableStatus.set(
    asset,
    card.card_type === 'collection'
      ? (kinds.length ? kinds : [undefined]).some((kind) => statusAllowed(kind, card.status))
      : statusAllowed(card.kind, card.status),
  );
  return asset;
}

export type CatalogQuery = {
  browse?: BrowserQuery;
  /** Restrict results before paging, for a game's allowlist. */
  allowedIds?: string[];
  allowedPacks?: string[];
  excludedIds?: string[];
  words?: string;
  kind?: CatalogKind;
  pack?: string;
  style?: string;
  /** Any-of lists: an asset matches when it matches one value; they replace `kind`, `pack` and `style` when set. */
  kinds?: CatalogKind[];
  packs?: string[];
  styles?: string[];
  types?: string[];
  /** Any-of music genres (`describe.genre`). */
  genres?: string[];
  license?: string;
  rightsFilter?: CatalogRightsFilter;
  use?: string;
  /** A cross-style use tag (`use:tabletop`): only assets whose pack curation gave that tag. */
  tag?: string;
  aiGenerated?: boolean;
  /** Editor-slot compatibility is applied before pagination, so incompatible rows cannot hide later matches. */
  editorKind?: 'animation' | 'music' | 'sfx';
  editorRig?: string;
  /** A game lock: its style family (plus `any`) and, when set, its compatibility sets or locked packs. */
  gameFamily?: string;
  gameSets?: string[];
  gamePacks?: string[];
  /** A game's resolved asset scope (`docs/<slug>/assets.scope.json`, #2382). */
  scope?: ResolvedAssetScope;
  /** Alternative discovery scope for tool cards; non-tool assets still use `scope`. */
  toolScope?: ResolvedAssetScope;
};

const toolStyles = new WeakMap<CatalogAsset, readonly string[] | null>();
function inGameLock(query: CatalogQuery, packId: string, style: string | null, ownSet?: string): boolean {
  if (query.gameFamily && style !== query.gameFamily && style !== 'any') return false;
  if (!query.gameSets?.length || style === 'any') return true;
  const set = setFor(packId)?.id ?? ownSet;
  return (!!set && query.gameSets.includes(set)) || !!query.gamePacks?.includes(packId);
}

const searchableText = new WeakMap<CatalogAsset, string>();
const rankDocuments = new WeakMap<CatalogAsset, PreparedSearchRank>();
const collectionKinds = new WeakMap<CatalogAsset, Set<CatalogKind>>();
const collectionAllowedKinds = new WeakMap<CatalogAsset, Set<CatalogKind>>();
const extraSearchText = new WeakMap<CatalogAsset, string>();
export function registerSearchText(asset: CatalogAsset, text: string): void {
  extraSearchText.set(asset, text);
}
export function registerRecoveredSearch(
  asset: CatalogAsset,
  kind: string,
  status: ResolvedCard['status'],
  text: string,
  styles?: readonly string[] | null,
): void {
  searchableStatus.set(asset, statusAllowed(kind, status));
  extraSearchText.set(asset, text);
  if (asset.kind === 'tool' && styles !== undefined) toolStyles.set(asset, styles);
}
const postingsByIndex = new WeakMap<CatalogIndex, Map<string, Uint32Array>>();
/** The per-asset search state, so the persisted snapshot (catalog-snapshot.ts) can save and restore it. */
export const catalogSearchState = {
  textOf,
  searchableText,
  rankDocuments,
  collectionKinds,
  collectionAllowedKinds,
  searchableStatus,
  generatedSets,
  toolStyles,
};
export function searchTokens(text: string): string[] {
  return text
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word));
}

/** The narrower type a card's subkind names: its first part, or for audio the part after music/ or sfx/. */
function catalogType(kind: string | undefined, subkind: string | undefined): string | undefined {
  if (!subkind) return;
  const [top, ...rest] = subkind.toLowerCase().split('/');
  if (kind === 'audio') {
    if (top === 'ambience') return 'ambience';
    return top === 'music' || top === 'sfx' ? rest[0] || undefined : undefined;
  }
  return top || undefined;
}

/** The style value that selects and counts assets with no style family. */
const NO_STYLE = 'none';

function anyOf<T>(one: T | undefined, many: readonly T[] | undefined): readonly T[] | undefined {
  return many?.length ? many : one ? [one] : undefined;
}

function kindMatches(wanted: CatalogKind, actual: CatalogKind | null): boolean {
  return wanted === actual || (wanted === 'sprite' && (actual === 'tile' || actual === 'sheet'));
}

function hasKind(kinds: ReadonlySet<CatalogKind> | undefined, wanted: CatalogKind): boolean {
  if (!kinds) return false;
  for (const kind of kinds) if (kindMatches(wanted, kind)) return true;
  return false;
}
function textOf(asset: CatalogAsset): string {
  let text = searchableText.get(asset);
  if (text === undefined) {
    text = [
      asset.id,
      asset.title,
      asset.kind,
      asset.pack.id,
      asset.pack.title,
      asset.pack.vendor,
      asset.style,
      asset.license,
      ...asset.rights.uses,
      ...asset.tags,
      extraSearchText.get(asset),
    ].join(' ');
    text = ` ${searchTokens(text).join(' ')} `;
    searchableText.set(asset, text);
    extraSearchText.delete(asset);
  }
  return text;
}

/** Prepare stable ordering and searchable text once when rebuilding the projection. */
function* prepareCatalogSteps(index: CatalogIndex, sorted = false): Generator<void, void> {
  if (!sorted) index.assets.sort((a, b) => a.id.localeCompare(b.id));
  const tokensOf = (asset: CatalogAsset) => new Set(textOf(asset).trim().split(' ').filter(Boolean));
  const counts = new Map<string, number>();
  let processed = 0;
  for (const asset of index.assets) {
    if (++processed % 128 === 0) yield;
    for (const token of tokensOf(asset)) counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const postings = new Map<string, Uint32Array>();
  const offsets = new Map<string, number>();
  for (const [token, count] of counts) {
    if (++processed % 128 === 0) yield;
    postings.set(token, new Uint32Array(count));
    offsets.set(token, 0);
  }
  for (let position = 0; position < index.assets.length; position++) {
    if (position % 128 === 0) yield;
    for (const token of tokensOf(index.assets[position]!)) {
      const offset = offsets.get(token)!;
      postings.get(token)![offset] = position;
      offsets.set(token, offset + 1);
    }
  }
  postingsByIndex.set(index, postings);
}

export function prepareCatalog(index: CatalogIndex): void {
  const steps = prepareCatalogSteps(index);
  while (!steps.next().done) {
    /* run synchronously for existing callers */
  }
}

export async function prepareCatalogAsync(index: CatalogIndex): Promise<void> {
  await sortCatalogAssets(index);
  const steps = prepareCatalogSteps(index, true);
  while (!steps.next().done) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Sort without blocking the API on a large file-only catalogue. */
export async function sortCatalogAssets(index: CatalogIndex): Promise<void> {
  index.assets = await cooperativeSort(index.assets, (a, b) => a.id.localeCompare(b.id));
}

/** The packs curation gave a use tag; read from the pack id, since lean snapshot rows carry no asset tags. */
function packsTagged(tag: string): Set<string> {
  return new Set((loadPackTags() as Record<string, string[] | undefined>)[tag] ?? []);
}

function catalogFilter(query: CatalogQuery, words: string[]) {
  const allowedIds =
    query.allowedIds === undefined && query.allowedPacks === undefined ? undefined : new Set(query.allowedIds ?? []);
  const allowedPacks = new Set(query.allowedPacks ?? []);
  const excludedIds = new Set(query.excludedIds ?? []);
  const kinds = anyOf(query.kind, query.kinds);
  const packs = anyOf(query.pack, query.packs);
  const styles = anyOf(query.style, query.styles);
  const types = query.types?.length ? query.types : undefined;
  const genres = query.genres?.length ? query.genres : undefined;
  const tagged = query.tag === undefined ? undefined : packsTagged(query.tag);
  const inScope = query.scope ? assetScopeMatcher(query.scope) : undefined;
  const inToolScope = query.toolScope ? assetScopeMatcher(query.toolScope) : inScope;
  return (asset: CatalogAsset, tokensVerified = false) => {
    if (query.editorKind) {
      if (asset.unindexed || asset.cardType === 'collection') return false;
      const ownClips =
        query.editorKind === 'animation' &&
        !!query.editorRig &&
        asset.kind === 'model' &&
        asset.rigId === query.editorRig;
      if (!ownClips && (asset.kind !== query.editorKind || (query.editorRig && asset.targetRigId !== query.editorRig)))
        return false;
      const source = asset.previews.source;
      if (!source?.startsWith('/api/catalog/') || source.includes('\\')) return false;
      try {
        if (!new URL(source, 'https://catalogue.invalid').pathname.startsWith('/api/catalog/')) return false;
      } catch {
        return false;
      }
      if (query.editorKind === 'animation' && asset.clips.length === 0) return false;
    }
    if (excludedIds.has(asset.id)) return false;
    const tool = asset.kind === 'tool' && asset.cardType !== 'collection';
    const scope = tool ? inToolScope : inScope;
    if (scope && !scope(asset.id)) return false;
    if (allowedIds && !allowedIds.has(asset.id) && !allowedPacks.has(asset.pack.id)) return false;
    if (searchableStatus.get(asset) === false) return false;
    if (
      query.browse &&
      (asset.cardType === 'collection' || !browserMatches(asset, query.browse, generatedSets.get(asset)))
    )
      return false;
    if (kinds && !kinds.some((kind) => kindMatches(kind, asset.kind) || hasKind(collectionKinds.get(asset), kind)))
      return false;
    if (kinds && asset.cardType === 'collection') {
      if (!kinds.some((kind) => hasKind(collectionAllowedKinds.get(asset), kind))) return false;
    }
    if (packs && !packs.includes(asset.pack.id)) return false;
    const declaredToolStyles = tool ? toolStyles.get(asset) : undefined;
    if (
      styles &&
      !styles.includes(asset.style ?? NO_STYLE) &&
      !declaredToolStyles?.some((style) => styles.includes(style))
    )
      return false;
    if (types && (asset.cardType === 'collection' || !types.includes(asset.type as string))) return false;
    if (genres && !asset.genres?.some((genre) => genres.includes(genre))) return false;
    if (query.license && asset.license !== query.license) return false;
    if (!matchesCatalogRights(asset, query.rightsFilter)) return false;
    if (query.use && !asset.rights.uses.some((use) => use === query.use)) return false;
    if (tagged && !tagged.has(asset.pack.id)) return false;
    if (query.aiGenerated !== undefined && asset.aiGenerated !== query.aiGenerated) return false;
    // Tools work with art-pack sets. Their own compatibility comes from the declared tool styles.
    const fitsGame = tool
      ? toolFitsFamily(declaredToolStyles, query.gameFamily, asset.style)
      : inGameLock(query, asset.pack.id, asset.style, generatedSets.get(asset));
    if (!fitsGame) return false;
    return tokensVerified || words.length === 0 || words.every((word) => textOf(asset).includes(` ${word} `));
  };
}

/** Identical deterministic ordering for every caller of the catalogue. */
export function searchCatalog(index: CatalogIndex, query: CatalogQuery, usePostings = true): CatalogAsset[] {
  const words = searchTokens(query.words ?? '');
  if (query.words?.trim() && !words.length) return [];
  if (usePostings && !postingsByIndex.has(index)) prepareCatalog(index);
  const postings = usePostings ? postingsByIndex.get(index) : undefined;
  const lists: Uint32Array[] = [];
  for (const word of postings ? new Set(words) : []) {
    const list = postings!.get(word);
    if (!list) return [];
    lists.push(list);
  }
  lists.sort((a, b) => a.length - b.length);
  const candidates = lists[0];
  const matches = catalogFilter(query, words);
  if (!candidates) return index.assets.filter((asset) => matches(asset));
  const result: CatalogAsset[] = [];
  const positions = new Uint32Array(lists.length);
  for (const position of candidates) {
    let found = true;
    for (let at = 1; at < lists.length; at++) {
      const list = lists[at]!;
      let offset = positions[at]!;
      while (offset < list.length && list[offset]! < position) offset++;
      positions[at] = offset;
      if (offset === list.length || list[offset] !== position) {
        found = false;
        break;
      }
    }
    if (!found) continue;
    const asset = index.assets[position]!;
    if (matches(asset, true)) result.push(asset);
  }
  return result;
}

const NO_RIGS = new Set<string>();

type Facets = Record<string, Record<string, number>>;
export type CatalogBrowseStats = { facets: Facets; matches: Record<string, number>; total: number };

export function catalogBrowseStats(existing?: CatalogBrowseStats) {
  const stats: CatalogBrowseStats = existing
    ? structuredClone(existing)
    : { facets: emptyFacets(), matches: Object.create(null) as Record<string, number>, total: 0 };
  if (existing) {
    const tags: Record<string, number> = Object.create(null);
    for (const [pack, count] of Object.entries(stats.facets.pack ?? {})) {
      for (const tag of tagsOfPack(pack)) tags[tag] = (tags[tag] ?? 0) + count;
    }
    stats.facets.tag = tags;
  }
  const packTags = new Map<string, string[]>();
  const count = (asset: CatalogAsset, amount: number) => {
    if (asset.cardType === 'collection') return;
    const add = (name: string, value: string) => {
      const bucket = stats.facets[name]!;
      bucket[value] = (bucket[value] ?? 0) + amount;
    };
    if (asset.kind) add('kind', asset.kind);
    add('pack', asset.pack.id);
    const toolStyle = asset.kind === 'tool' ? toolStyles.get(asset) : undefined;
    if (toolStyle?.length) for (const style of new Set([...toolStyle, asset.style ?? NO_STYLE])) add('style', style);
    else add('style', asset.style ?? NO_STYLE);
    if (asset.type) add('type', asset.type);
    for (const genre of asset.genres ?? []) add('genre', genre);
    add('license', asset.license);
    add('aiGenerated', String(asset.aiGenerated));
    for (const use of asset.rights.uses) add('use', use);
    let tags = packTags.get(asset.pack.id);
    if (!tags) packTags.set(asset.pack.id, (tags = tagsOfPack(asset.pack.id)));
    for (const tag of tags) add('tag', tag);
  };
  return {
    stats,
    count,
    add(asset: CatalogAsset) {
      stats.total++;
      const id = asset.pack.id;
      stats.matches[id] = (stats.matches[id] ?? 0) + 1;
      count(asset, 1);
    },
  };
}

function emptyFacets(): Facets {
  return {
    kind: Object.fromEntries(CATALOG_KINDS.map((value) => [value, 0])),
    pack: Object.create(null) as Record<string, number>,
    style: Object.create(null) as Record<string, number>,
    type: Object.create(null) as Record<string, number>,
    genre: Object.create(null) as Record<string, number>,
    license: Object.create(null) as Record<string, number>,
    use: Object.create(null) as Record<string, number>,
    tag: Object.create(null) as Record<string, number>,
    aiGenerated: Object.create(null) as Record<string, number>,
  };
}

/** Merge indexed and atlas assets. The snapshot may stream token-verified candidates. */
function* searchCatalogPageSteps(
  index: CatalogIndex,
  query: CatalogQuery,
  limit: number,
  cursor?: string,
  includeFacets = true,
  verifiedCandidates?: Iterable<CatalogAsset>,
  orderedBrowse = false,
  cachedBrowse?: CatalogBrowseStats,
  project?: (asset: CatalogAsset) => CatalogAsset,
) {
  const words = (query.words ?? '').split(/\s+/).filter(Boolean);
  const normalized = searchTokens(query.words ?? '');
  const browse = query.browse;
  const sort = browse?.sort;
  const ranked = normalized.length > 0 || !!sort;
  const filter = verifiedCandidates && catalogFilter(query, normalized);
  const scope = catalogCursorScope(query, index.generation);
  const position = cursor ? decodeCatalogCursor(cursor) : { ordinary: 0, atlas: -1, scope };
  if (!position) throw new RangeError('invalid catalogue cursor');
  if (position.scope !== scope) throw new CatalogCursorExpired();
  const ordered = orderedBrowse && !sort;
  const ordinaryStart = ordered ? position.ordinary : 0;
  // Sorting compact rows once is cheaper than maintaining large, repeatedly spliced per-pack lists on deep pages.
  const window = position.ordinary + limit;
  const retained = ordered ? limit : verifiedCandidates && (!project || window <= 512) ? window : undefined;
  const collate = sort
    ? new Intl.Collator('en', { sensitivity: 'base', numeric: browse?.path[0] === 'audio' }).compare
    : undefined;
  const alphabetical = collate
    ? (a: CatalogAsset, b: CatalogAsset) => (sort === 'za' ? -1 : 1) * collate(a.title, b.title)
    : undefined;
  const categories = new Map<
    string,
    BrowserCategory & { packIds: Set<string>; representatives: Map<string, CatalogAsset> }
  >();
  const views = new Set<string>();
  let trail: BrowserNode[] = [];
  const hasArtwork = (asset: CatalogAsset) =>
    asset.previews.thumb ||
    asset.previews.specimen ||
    asset.previews.diorama ||
    asset.previews.sheet ||
    isBrowserAudio(asset);
  const root = browse?.path.length === 0;
  const describe = (asset: CatalogAsset, amount: number, samples: readonly CatalogAsset[] = [asset]) => {
    if (!browse || amount === 0) return;
    const path = browserPathForQuery(asset, browse, generatedSets.get(asset));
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
      if (child && category.representatives.size < limit && !category.representatives.has(child.id))
        category.representatives.set(child.id, candidate);
      if (
        category.samples.length < limit &&
        (!root || !category.samples.some((sample) => sample.pack.id === candidate.pack.id))
      )
        category.samples.push(candidate);
    }
  };
  const rank = (asset: CatalogAsset) => catalogRank(asset, rankDocuments.get(asset), words, normalized, searchTokens);
  const { stats, count } = catalogBrowseStats(cachedBrowse);
  const { facets } = stats;
  const {
    ranked: ordinary,
    matches,
    total,
  } = cachedBrowse
    ? { ranked: [...verifiedCandidates!].map((asset) => ({ asset, rank: rank(asset) })), ...stats }
    : yield* rankCatalogMatches(
        verifiedCandidates ?? searchCatalog(index, query, includeFacets),
        rank,
        normalized.length > 0 && !sort,
        retained,
        filter && ((asset) => filter(asset, true)),
        includeFacets
          ? (asset) => {
              count(asset, 1);
              if (browse) describe(asset, 1);
            }
          : undefined,
        ordered ? ordinaryStart : undefined,
        project,
        alphabetical,
      );
  const pack = index.packs.find((item) => item.id === ATLAS_PACK);
  const collection = index.atlas?.cards.collections[ATLAS_COLLECTION_ID];
  const atlas: { asset: CatalogAsset; rank?: CatalogRank }[] = [];
  let atlasTotal = 0;
  const kinds = anyOf(query.kind, query.kinds);
  const packs = anyOf(query.pack, query.packs);
  const styles = anyOf(query.style, query.styles);
  if (
    index.atlas &&
    !query.editorKind &&
    (!query.words?.trim() || normalized.length > 0) &&
    pack &&
    collection &&
    (!kinds || kinds.includes('sprite')) &&
    (!packs || packs.includes(pack.id)) &&
    (!query.scope || scopeHasWholePack(query.scope, pack.id)) &&
    !query.types?.length &&
    !query.genres?.length &&
    (query.tag === undefined || (tagsOfPack(pack.id) as string[]).includes(query.tag))
  ) {
    const packInfo = { id: pack.id, vendor: pack.vendor, title: pack.title, storeUrl: pack.storeUrl };
    const exemplar = toCatalogAsset(collection, 'sprite', packInfo, collection);
    // The collection omits the item subkind assigned to each Atlas row.
    if (browse) exemplar.type = 'item';
    if (
      (!styles || styles.includes(exemplar.style ?? NO_STYLE)) &&
      (!query.license || exemplar.license === query.license) &&
      matchesCatalogRights(exemplar, query.rightsFilter) &&
      inGameLock(query, pack.id, exemplar.style) &&
      query.aiGenerated !== false &&
      (!browse || browserMatches(exemplar, browse))
    ) {
      const atlasCategories =
        includeFacets &&
        browse?.mode === 'categories' &&
        (categories.size > 0 || browse.path.length < browserPathForQuery(exemplar, browse).length);
      // Navigation only needs a few representatives. Alphabetical ordering applies to asset result pages.
      const atlasSort = atlasCategories || browse?.mode === 'facets' ? undefined : sort;
      const atlasRanked = normalized.length > 0 || !!atlasSort;
      const result = searchAtlasPage(
        index.atlas.root,
        index.atlas.cards,
        {
          words: searchTokens(query.words ?? ''),
          kind: 'sprite',
          use: query.use as import('@ogm/contracts').Use | undefined,
        },
        atlasRanked ? Math.max(0, position.atlas) : position.atlas,
        browse?.mode === 'facets' ? 0 : atlasCategories ? 4 : limit + 1,
        !query.use,
        includeFacets,
        query.allowedPacks?.includes(pack.id)
          ? undefined
          : query.allowedIds === undefined && query.allowedPacks !== undefined
            ? []
            : query.allowedIds?.map(atlasRow).filter((row): row is number => row !== undefined),
        query.excludedIds?.map(atlasRow).filter((row): row is number => row !== undefined),
        atlasSort,
      );
      if (includeFacets) count(exemplar, result.total);
      atlasTotal = result.total;
      for (const card of result.cards) {
        const asset = toCatalogAsset(card, 'sprite', packInfo, collection);
        asset.usedIn = index.usedIn?.get(asset.id) ?? [];
        const rank = sort
          ? undefined
          : catalogRank(asset, prepareSearchRank(card, NO_RIGS), words, normalized, searchTokens);
        atlas.push({ asset, rank });
      }
      if (includeFacets && browse)
        describe(
          exemplar,
          result.total,
          atlas.map(({ asset }) => asset),
        );
    }
  }
  const browser = browse
    ? {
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
      }
    : undefined;
  // Navigation requests only need counts and small representative tiles.
  if (browse?.mode === 'facets' || (browse?.mode === 'categories' && categories.size > 0))
    return { assets: [], facets, browser, nextCursor: null, matches: facets.pack! };

  // One list: the head of each source competes on the same rank; ties keep indexed cards first.
  const assets: CatalogAsset[] = [];
  const next = { ordinary: position.ordinary, atlas: position.atlas };
  let atlasPosition = 0;
  while (assets.length < limit && (next.ordinary - ordinaryStart < ordinary.length || atlasPosition < atlas.length)) {
    const head = ordinary[next.ordinary - ordinaryStart];
    const candidate = atlas[atlasPosition];
    if (
      candidate &&
      (!head ||
        (alphabetical ? alphabetical(candidate.asset, head.asset) : compareCatalogRank(candidate.rank!, head.rank!)) <
          0)
    ) {
      assets.push(candidate.asset);
      atlasPosition++;
      next.atlas = ranked ? Math.max(0, next.atlas) + 1 : atlasRow(candidate.asset.id)!;
    } else {
      assets.push(head!.asset);
      next.ordinary++;
    }
  }
  const hasMore = next.ordinary < total || atlasPosition < atlas.length;
  // Every match per pack, so a caller can say what the page left out (#1665).
  if (atlasTotal > 0 && pack) matches[pack.id] = (matches[pack.id] ?? 0) + atlasTotal;
  return {
    assets,
    facets,
    nextCursor: hasMore ? encodeCatalogCursor(next, scope) : null,
    matches,
    ...(browser ? { browser } : {}),
  };
}

export function searchCatalogPage(...args: Parameters<typeof searchCatalogPageSteps>) {
  const steps = searchCatalogPageSteps(...args);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Yield between batches when serving a streamed snapshot query alongside other API requests. */
export async function searchCatalogPageAsync(...args: Parameters<typeof searchCatalogPageSteps>) {
  const steps = searchCatalogPageSteps(...args);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
