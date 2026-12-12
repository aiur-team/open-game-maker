import { existsSync } from 'node:fs';
import { extname } from 'node:path';

import { ATLAS_COLLECTION_ID, ATLAS_PACK, atlasDatabasePath, isAtlasSpriteId } from './atlas.js';
import { atlasRow } from './catalog-ids.js';
import { catalogAssetVisible } from './catalog-state.js';
import { atlasTaxonomy, taxonomyPackSets } from './catalog-taxonomy-data.js';
import { catalogTaxonomyPage } from './catalog-taxonomy-page.js';
import { catalogAudioSourceHash, catalogTaxonomy } from './catalog-taxonomy.js';
import type { CatalogAsset, CatalogIndex } from './catalog.js';
import { taxonomyThumbnailNodeKey, thumbnailHash, thumbnailRightsKey } from './taxonomy-thumbnail-store.js';
import type { TaxonomyAssignment } from './taxonomy.js';

type SpriteFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
  sheetWidth: number;
  sheetHeight: number;
};

type CandidateSource =
  | { kind: 'file'; path: string; crop?: SpriteFrame; restrictedOriginal?: string }
  | { kind: 'atlas'; row: number }
  | { kind: 'waveform'; audioPath: string; intake?: { path: string; sourceHash: string } };

export type TaxonomyThumbnailCandidate = {
  id: string;
  pack: string;
  tags: string[];
  pixelArt: boolean;
  rights: string;
  source: CandidateSource;
  alternates?: CandidateSource[];
};

type ThumbnailNode = { path: string[]; candidates: TaxonomyThumbnailCandidate[] };

const PREVIEW_ROLES = ['thumb', 'specimen', 'diorama', 'sheet', 'waveform'] as const;
const RASTER = new Set(['.png', '.webp', '.jpeg', '.jpg', '.gif']);
const ATLAS_SAMPLE_SIZE = 64;

/** Match the branches used by taxonomyTreeBuilder, including every applicable audio style. */
function paths(assignment: TaxonomyAssignment): string[][] {
  const { type, look, family, content, audioKind, audioStyles, pack } = assignment;
  if (type === 'visual') return [[type, look ?? 'unknown', family ?? 'unknown', content ?? 'unknown', pack]];
  if (type === 'audio') {
    return (audioStyles.length ? audioStyles : ['unknown']).map((style) => [type, audioKind ?? 'unknown', style, pack]);
  }
  return [[type, pack]];
}

export function taxonomyThumbnailNodePaths(assignment: TaxonomyAssignment): string[][] {
  const nodes = new Map<string, string[]>();
  for (const branch of paths(assignment)) {
    for (let length = 1; length <= branch.length; length++) {
      const path = branch.slice(0, length);
      nodes.set(taxonomyThumbnailNodeKey(path), path);
    }
  }
  return [...nodes.values()];
}

function spriteFrame(asset: CatalogAsset): SpriteFrame | undefined {
  if (!asset.sprite) return;
  const { sheet, animations } = asset.sprite;
  const { cols, rows, frame_w: width, frame_h: height, margin_px: margin = 0, spacing_px: spacing = 0 } = sheet;
  if (
    ![cols, rows, width, height].every((value) => Number.isSafeInteger(value) && value > 0) ||
    ![margin, spacing].every((value) => Number.isSafeInteger(value) && value >= 0) ||
    cols * rows === 1
  )
    return;
  const first = animations[0]?.frames[0] ?? 0;
  const frame = Number.isSafeInteger(first) && first >= 0 && first < cols * rows ? first : 0;
  return {
    left: margin + (frame % cols) * (width + spacing),
    top: margin + Math.floor(frame / cols) * (height + spacing),
    width,
    height,
    sheetWidth: margin * 2 + cols * width + (cols - 1) * spacing,
    sheetHeight: margin * 2 + rows * height + (rows - 1) * spacing,
  };
}

function previewSources(index: CatalogIndex, asset: CatalogAsset): CandidateSource[] {
  const sources: CandidateSource[] = [];
  const media = index.recovered.get(asset.id);
  if (!media?.rights.uses.length) return sources;
  const { sourcePath, rights } = media;
  const canUseOriginal = rights.redistribution === 'free' && rights.uses.includes('in-game');
  for (const role of PREVIEW_ROLES) {
    const path = media.previews[role];
    if (
      !path ||
      !RASTER.has(extname(path).toLowerCase()) ||
      path === sourcePath ||
      sources.some((source) => source.kind === 'file' && source.path === path)
    )
      continue;
    if (!canUseOriginal && /(?:^|[\\/])(?:extracted|originals)[\\/]/u.test(path)) continue;
    const crop = role === 'thumb' || role === 'sheet' ? spriteFrame(asset) : undefined;
    sources.push({
      kind: 'file',
      path,
      ...(crop ? { crop } : {}),
      ...(!canUseOriginal && sourcePath ? { restrictedOriginal: sourcePath } : {}),
    });
  }
  if (canUseOriginal && sourcePath && RASTER.has(extname(sourcePath).toLowerCase())) {
    const crop = spriteFrame(asset);
    sources.push({ kind: 'file', path: sourcePath, ...(crop ? { crop } : {}) });
  }
  if (sourcePath && ['music', 'sfx', 'voice'].some((kind) => kind === asset.kind)) {
    const sourceHash = catalogAudioSourceHash(asset);
    const top = ['packs', 'inspiration'].find((entry) => sourcePath.startsWith(`${entry}/${asset.pack.id}/`));
    const intake =
      sourceHash && top && /^[a-z0-9][a-z0-9-]*$/u.test(asset.pack.id)
        ? { path: `${top}/${asset.pack.id}/derived/waveforms/${thumbnailHash(asset.id)}.json`, sourceHash }
        : undefined;
    sources.push({ kind: 'waveform', audioPath: sourcePath, ...(intake ? { intake } : {}) });
  }
  return sources;
}

function toCandidate(
  asset: CatalogAsset,
  assignment: TaxonomyAssignment,
  source: CandidateSource,
  alternates: CandidateSource[],
): TaxonomyThumbnailCandidate {
  // Branch tags let overview nodes represent several children when item-level tagging is sparse.
  const tags = new Set(asset.tags.map((tag) => tag.toLowerCase().trim()).filter(Boolean));
  for (const [name, value] of [
    ['look', assignment.look],
    ['family', assignment.family],
    ['content', assignment.content],
    ['audio', assignment.audioKind],
    ['kind', asset.kind],
    ['type', asset.type],
  ]) {
    if (value) tags.add(`${name}:${value}`);
  }
  for (const value of assignment.audioStyles) tags.add(`style:${value}`);
  return {
    id: asset.id,
    pack: asset.pack.id,
    tags: [...tags],
    pixelArt: assignment.look === 'pixel-art',
    rights: thumbnailRightsKey(asset.rights),
    source,
    ...(alternates.length ? { alternates } : {}),
  };
}

/** Build candidate pools once from the projection and sample each lazy atlas content branch. */
export async function taxonomyThumbnailCandidates(index: CatalogIndex): Promise<Map<string, ThumbnailNode>> {
  const nodes = new Map<string, ThumbnailNode>();
  const add = (asset: CatalogAsset, assignment: TaxonomyAssignment, [source, ...alternates]: CandidateSource[]) => {
    const candidate = source && toCandidate(asset, assignment, source, alternates);
    for (const path of taxonomyThumbnailNodePaths(assignment)) {
      const key = taxonomyThumbnailNodeKey(path);
      let node = nodes.get(key);
      if (!node) nodes.set(key, (node = { path, candidates: [] }));
      if (candidate) node.candidates.push(candidate);
    }
  };
  const sets = taxonomyPackSets();
  const atlas = index.atlas;
  const collection = atlas?.cards.collections[ATLAS_COLLECTION_ID];
  const hasLazyAtlas =
    atlas &&
    collection &&
    index.packs.some((pack) => pack.id === ATLAS_PACK) &&
    existsSync(atlasDatabasePath(atlas.root));
  for (let offset = 0; offset < index.assets.length; offset++) {
    if (offset % 512 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    const asset = index.assets[offset]!;
    if (asset.cardType === 'collection' || !catalogAssetVisible(asset)) continue;
    if (hasLazyAtlas && isAtlasSpriteId(asset.id)) continue;
    add(asset, catalogTaxonomy(asset, sets), previewSources(index, asset));
  }
  if (collection && hasLazyAtlas) {
    const { look, family } = atlasTaxonomy(collection, sets);
    for (const content of ['items', 'monsters']) {
      const { assets } = await catalogTaxonomyPage(
        index,
        {},
        { type: 'visual', look: look ?? 'unknown', family: family ?? 'unknown', content, pack: ATLAS_PACK },
        ATLAS_SAMPLE_SIZE,
      );
      for (const asset of assets) {
        const row = atlasRow(asset.id);
        if (row !== undefined) add(asset, asset.taxonomy, [{ kind: 'atlas', row }]);
      }
    }
  }
  return nodes;
}

function sourceKey(source: CandidateSource): string {
  if (source.kind === 'atlas') return `atlas:${source.row}`;
  if (source.kind === 'waveform') return `waveform:${source.intake?.sourceHash ?? source.audioPath}`;
  return `file:${source.path}:${JSON.stringify(source.crop)}`;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Recalculate uncovered tags only after the caller accepts a usable image. */
export function* taxonomyThumbnailChoices(
  candidates: readonly TaxonomyThumbnailCandidate[],
  limit = 4,
): Generator<TaxonomyThumbnailCandidate, void, boolean> {
  const tags = new Set<string>();
  const ids = new Set<string>();
  const sources = new Set<string>();
  const entries = candidates.map((candidate) => ({
    candidate,
    // A shared preferred image can fail. Preserve another asset's distinct alternate until the renderer tries it.
    source: JSON.stringify([candidate.source, ...(candidate.alternates ?? [])].map(sourceKey)),
    tried: false,
    gain: 0,
  }));
  while (ids.size < limit) {
    const ranked: typeof entries = [];
    for (const entry of entries) {
      const { candidate, source } = entry;
      if (entry.tried || ids.has(candidate.id) || sources.has(source)) continue;
      entry.gain = 0;
      for (const tag of candidate.tags) if (!tags.has(tag)) entry.gain++;
      ranked.push(entry);
    }
    ranked.sort(
      (a, b) => b.gain - a.gain || compareText(a.candidate.id, b.candidate.id) || compareText(a.source, b.source),
    );
    const before = ids.size;
    for (const entry of ranked) {
      entry.tried = true;
      const { candidate, source } = entry;
      if (!(yield candidate)) continue;
      ids.add(candidate.id);
      sources.add(source);
      for (const tag of candidate.tags) tags.add(tag);
      break;
    }
    if (ids.size === before) return;
  }
}

/** Repeatedly take the asset that adds the most previously uncovered tags. */
export function rankTaxonomyThumbnailCandidates(
  candidates: readonly TaxonomyThumbnailCandidate[],
  limit = 4,
): TaxonomyThumbnailCandidate[] {
  const choices = taxonomyThumbnailChoices(candidates, limit);
  const selected: TaxonomyThumbnailCandidate[] = [];
  for (let next = choices.next(); !next.done; next = choices.next(true)) selected.push(next.value);
  return selected;
}
