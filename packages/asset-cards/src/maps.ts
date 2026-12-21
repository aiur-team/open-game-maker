import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { layoutMetrics, validateLayoutSpec, type MapLayoutSpec } from '@ogm/contracts';

import { statusAllowed } from './search.js';
import type { CardIndex, ResolvedCard } from './types.js';
import { ensureIndexDirectory, lockFile } from './index-lock.js';

/** The map-inspiration index: layout columns, kept beside `cards.index.json`. */
export const MAP_INDEX_PATH = join('index', 'maps.index.json');
export const MAP_LAYOUTS_DIR = join('index', 'map-layouts');

/** C3 §12 / the map-layout-spec feature vocabulary, plus the drawn structures a builder asks for by name. */
export const MAP_FEATURES = [
  'pillar',
  'water',
  'pit',
  'chasm',
  'lava',
  'altar',
  'statue',
  'throne',
  'tomb',
  'sarcophagus',
  'trap',
  'treasure',
  'chest',
  'fireplace',
  'well',
  'fountain',
  'bed',
  'table',
  'bookshelf',
  'barrel',
  'crate',
  'rubble',
  'stalagmite',
  'cage',
  'portal',
  'lever',
  'light-source',
  'spawn-hint',
  'exit-hint',
  'road',
  'bridge',
  'stairs',
  'door',
] as const;

export type MapFeature = (typeof MAP_FEATURES)[number];

const FEATURES = new Set<string>(MAP_FEATURES);

/**
 * One queryable row per map or tileset. Source and preview fields are included only for vision-authorized maps.
 */
export type LayoutRow = {
  id: string;
  /** Searchable title and source metadata, exposed only when vision input is permitted. */
  title?: string;
  collection?: string;
  source_file?: string;
  source_folder?: string;
  content_hash?: string;
  thumbnail?: string;
  /** Vision-authorized descriptive words, including tags without dedicated map columns. */
  search_text?: string[];
  /** The local map tagger used, when known. */
  tagger?: 'qwen' | 'clip-fallback';
  /** `map` for an inspiration map, `tileset` for a tile card a map can be drawn with. */
  resource: 'map' | 'tileset';
  /** Map type for a map; the compatibility set (else the style family) for a tileset. */
  type: string | null;
  /** Judged themes plus the card's environments: what a type or biome filter may match. */
  themes: string[];
  biome: string | null;
  scale: string | null;
  grid: 'square' | 'hex' | 'none' | null;
  cols: number | null;
  rows: number | null;
  cell_px: number | null;
  rooms: number | null;
  connections: number | null;
  entrances: number | null;
  dead_ends: number | null;
  loops: number | null;
  secrets: number | null;
  levels: number | null;
  size: string | null;
  flow: string | null;
  features: string[];
  /** `spec` when the graph counts come from a validated layout spec, `card` when only code measurements exist. */
  from: 'spec' | 'card';
  /** The selected validated spec, used to write a graph lookup without exposing its source path. */
  layout_id: string | null;
};

export type MapIndex = { version: 1; built: string; vocab: string; rows: LayoutRow[] };

/** A spec that passed `validateLayoutSpec` and whose graph agrees with its `tags.computed`. */
export type LayoutSpecRow = Pick<MapLayoutSpec, 'id' | 'source' | 'grid' | 'tags' | 'features'>;

const TILE = (card: ResolvedCard) => card.kind === 'sprite' && card.subkind === 'tile';

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/** Every feature word a card already carries, filtered to the closed vocabulary. */
export function featuresOf(card: ResolvedCard): MapFeature[] {
  const describe = card.describe ?? {};
  const words = [...(card.map?.layout?.features ?? []), ...(describe.objects ?? []), ...(describe.keywords ?? [])];
  const found = words.map((word) => word.toLowerCase().trim()).filter((word) => FEATURES.has(word));
  if ((card.resolved.environments ?? []).includes('road')) found.push('road');
  return unique(found.sort()) as MapFeature[];
}

/** The grid: the card's own block, else the spec's, else the export's detected cell size (a square grid). */
function gridOf(card: ResolvedCard, spec: LayoutSpecRow | undefined): Partial<LayoutRow> {
  const block = card.map?.layout?.grid;
  const detected = card.map?.grid_detected;
  const grid = spec?.grid;
  return {
    grid: block?.type ?? grid?.type ?? (detected?.cell_px ? 'square' : null),
    cols: block?.cols ?? grid?.cols ?? detected?.cols ?? null,
    rows: block?.rows ?? grid?.rows ?? detected?.rows ?? null,
    cell_px: block?.cell_px ?? grid?.cell_px ?? detected?.cell_px ?? null,
  };
}

/** C3 §12 counts: the card's own layout block first, then a validated spec, so a re-tagged card wins over the join. */
function countsOf(card: ResolvedCard, spec: LayoutSpecRow | undefined): Partial<LayoutRow> {
  const block = card.map?.layout;
  const computed = spec?.tags.computed;
  return {
    rooms: block?.rooms ?? computed?.room_count ?? null,
    connections: block?.connections ?? computed?.connection_count ?? null,
    entrances: block?.entrances ?? computed?.entrance_count ?? null,
    dead_ends: block?.dead_ends ?? computed?.dead_end_count ?? null,
    loops: block?.loops ?? computed?.loop_count ?? null,
    secrets: block?.secrets ?? computed?.secret_count ?? null,
    levels: block?.levels ?? card.map?.levels_shown ?? null,
    size: block?.size_class ?? computed?.size_class ?? null,
    flow: block?.flow ?? spec?.tags.judged.flow ?? null,
  };
}

/** Every place word a filter may use: the spec's judged themes, then the card's judged environments. */
function themesOf(card: ResolvedCard, spec: LayoutSpecRow | undefined): string[] {
  const judged = spec?.tags.judged.themes ?? [];
  return [...new Set([...judged, ...(card.resolved.environments ?? [])])];
}

function searchText(card: ResolvedCard): string[] {
  const describe = card.describe ?? {};
  return unique([
    ...(describe.description ? [describe.description] : []),
    ...(describe.objects ?? []),
    ...(describe.keywords ?? []),
    ...(describe.hints ?? []),
    ...(card.resolved.settings ?? []),
    ...(describe.moods ?? []),
    ...(describe.materials ?? []),
  ]);
}

/** Map types that are not themselves an environment word, so a card without judged environments still gets a place. */
const BIOME_OF_TYPE: Record<string, string> = {
  keep: 'castle',
  building: 'interior',
  ship: 'ocean',
  wilderness: 'forest',
};

/** The biome is a place, never a paragraph: the card's layout block, then its judged environments, then its map type. */
function biomeOf(card: ResolvedCard): string | null {
  const block = card.map?.layout;
  if (block?.biome) return block.biome;
  const environment = (card.resolved.environments ?? [])[0];
  if (environment) return environment;
  const type = card.map?.map_type;
  if (type === undefined) return null;
  return BIOME_OF_TYPE[type] ?? (type === 'battlemap' || type === 'region' ? null : type);
}

/**
 * One row per map or tileset resource, or `null` when the resource is not one an agent may build from: inspiration
 * maps need `derive-layout` (C3 §10) and tilesets need `in-game`, and standees, symbol sheets and unusable images are
 * not maps at all.
 */
export function layoutRow(card: ResolvedCard, spec?: LayoutSpecRow): LayoutRow | null {
  if (TILE(card)) {
    const sheet = card.sprite?.sheet;
    return {
      id: card.id,
      resource: 'tileset',
      type: card.resolved.set ?? card.resolved.style_family ?? null,
      themes: themesOf(card, undefined),
      biome: biomeOf(card),
      scale: 'battlemap',
      grid: card.sprite?.tile_px ? 'square' : null,
      cols: sheet?.cols ?? null,
      rows: sheet?.rows ?? null,
      cell_px: card.sprite?.tile_px ?? null,
      rooms: null,
      connections: null,
      entrances: null,
      dead_ends: null,
      loops: null,
      secrets: null,
      levels: null,
      size: null,
      flow: null,
      features: featuresOf(card),
      from: 'card',
      layout_id: null,
    };
  }
  if (card.kind !== 'inspiration' || card.subkind !== 'map') return null;
  if (card.map?.is_map === false || card.map?.usable === 'no') return null;
  const canDerive = card.resolved.rights.uses.includes('derive-layout');
  const allowedSpec = canDerive ? spec : undefined;
  const tagger = card.provenance?.describe?.tool?.split(':').at(-1);
  const row: LayoutRow = {
    id: card.id,
    ...(card.resolved.rights.uses.includes('vision-input')
      ? {
          title: card.title,
          collection: card.collection,
          source_file: card.source?.files.find((file) => file.role === 'primary')?.path,
          source_folder: card.library_root,
          content_hash: card.source?.content_hash,
          thumbnail: card.previews?.thumb,
          search_text: searchText(card),
          ...(tagger === 'qwen' || tagger === 'clip-fallback' ? { tagger } : {}),
        }
      : {}),
    resource: 'map',
    type: card.map?.map_type ?? null,
    themes: themesOf(card, allowedSpec),
    biome: biomeOf(card),
    scale: card.map?.scale ?? null,
    grid: null,
    cols: null,
    rows: null,
    cell_px: null,
    rooms: null,
    connections: null,
    entrances: null,
    dead_ends: null,
    loops: null,
    secrets: null,
    levels: null,
    size: null,
    flow: null,
    features: featuresOf(card),
    from: allowedSpec ? 'spec' : 'card',
    layout_id: allowedSpec?.id ?? null,
  };
  return { ...row, ...gridOf(card, allowedSpec), ...(canDerive ? countsOf(card, allowedSpec) : {}) };
}

/**
 * Maps with vision-input can be discovered, but only derive-layout permits joining a graph. Tilesets need in-game.
 */
export function buildMapIndex(
  index: CardIndex,
  specs: LayoutSpecRow[] = [],
  started = Date.now(),
): { maps: MapIndex; hidden: number } {
  const byCard = new Map<string, LayoutSpecRow[]>();
  for (const spec of specs) byCard.set(spec.source.card_id, [...(byCard.get(spec.source.card_id) ?? []), spec]);
  const rows: LayoutRow[] = [];
  let hidden = 0;
  for (const card of index.cards) {
    if (!statusAllowed(card.kind, card.status)) continue;
    const candidates = byCard.get(card.id) ?? [];
    const uses = card.resolved.rights.uses;
    const spec = uses.includes('derive-layout')
      ? candidates.find((one) => one.id === card.map?.layout_spec.id)
      : undefined;
    const row = layoutRow(card, spec);
    if (!row) continue;
    const allowed =
      row.resource === 'map'
        ? uses.includes('derive-layout') || uses.includes('vision-input')
        : uses.includes('in-game');
    if (!allowed) {
      hidden += 1;
      continue;
    }
    rows.push(row);
  }
  rows.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { maps: { version: 1, built: new Date(started).toISOString(), vocab: index.vocab, rows }, hidden };
}

export async function writeMapIndex(root: string, maps: MapIndex): Promise<string> {
  const path = join(root, MAP_INDEX_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeMapFile(path, maps);
  return path;
}

async function writeMapFile(path: string, data: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.part`;
  try {
    await writeFile(temporary, `${JSON.stringify(data)}\n`, { flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}

/** Publish the graph lookups and rows together; a late, older scan cannot replace a newer one. */
export async function writeMapProjection(root: string, maps: MapIndex, specs: MapLayoutSpec[]): Promise<string> {
  const release = await lockFile(join(ensureIndexDirectory(root), '.maps.index.lock'));
  if (!release) throw new Error('could not acquire map index lock');
  try {
    const previous = await loadMapIndex(root);
    if (previous.built > maps.built) return join(root, MAP_INDEX_PATH);
    await writeMapLayouts(root, maps, specs);
    return await writeMapIndex(root, maps);
  } finally {
    await release();
  }
}

function mapLayoutPath(root: string, cardId: string): string {
  const key = createHash('sha256').update(cardId).digest('hex');
  return join(root, MAP_LAYOUTS_DIR, `${key}.json`);
}

/** Write one rights-gated derived graph per indexed map, keyed without exposing a source-library path. */
export async function writeMapLayouts(root: string, maps: MapIndex, specs: MapLayoutSpec[]): Promise<number> {
  const byBinding = new Map<string, MapLayoutSpec>();
  for (const spec of specs) {
    const binding = JSON.stringify([spec.source.card_id, spec.id]);
    // Match buildMapIndex's first matching spec for this binding.
    if (!byBinding.has(binding)) byBinding.set(binding, spec);
  }
  const selected = maps.rows.flatMap((row) => {
    if (row.resource !== 'map' || row.layout_id === null) return [];
    const spec = byBinding.get(JSON.stringify([row.id, row.layout_id]));
    return spec ? [{ cardId: row.id, spec }] : [];
  });
  await mkdir(join(root, MAP_LAYOUTS_DIR), { recursive: true });
  await Promise.all(selected.map(({ cardId, spec }) => writeMapFile(mapLayoutPath(root, cardId), spec)));
  return selected.length;
}

/** Read one derived graph. Recheck its index binding and graph invariants so stale or modified caches fail closed. */
export async function loadMapLayout(
  root: string,
  cardId: string,
  expectedLayoutId: string,
): Promise<MapLayoutSpec | null> {
  try {
    const result = validateLayoutSpec(JSON.parse(await readFile(mapLayoutPath(root, cardId), 'utf8')));
    if (!result.ok) return null;
    const spec = result.spec;
    if (spec.source.card_id !== cardId || spec.id !== expectedLayoutId || spec.extraction.status === 'image-only') {
      return null;
    }
    const metrics = layoutMetrics(spec);
    const computed = spec.tags.computed;
    const countsAgree = (
      ['room_count', 'connection_count', 'loop_count', 'dead_end_count', 'secret_count'] as const
    ).every((key) => metrics[key] === computed[key]);
    return countsAgree &&
      metrics.endpoints_ok &&
      metrics.areas_ok &&
      metrics.total_area_cells === computed.total_area_cells
      ? spec
      : null;
  } catch {
    return null;
  }
}

/** The map index, or an empty one: a missing file means "run `gm maps index`", never a scan. */
export async function loadMapIndex(root: string): Promise<MapIndex> {
  try {
    const parsed = JSON.parse(await readFile(join(root, MAP_INDEX_PATH), 'utf8')) as MapIndex;
    return parsed.version === 1 && Array.isArray(parsed.rows) ? parsed : { version: 1, built: '', vocab: '', rows: [] };
  } catch {
    return { version: 1, built: '', vocab: '', rows: [] };
  }
}
