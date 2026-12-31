import type { CatalogAsset } from './catalog.js';
import { ATLAS_COLLECTION_ID } from './atlas-identity.js';
import { catalogTaxonomy, catalogTaxonomyEvidence } from './catalog-taxonomy.js';
import { curatedStyleFamily, loadFamilies, type StyleSet } from './families.js';
import { isVfxPack, VFX_GROUP_IDS, vfxGroup } from './vfx.js';

export type BrowserNode = { id: string; label: string };
export type BrowserQuery = {
  path: string[];
  view?: string;
  sort?: 'az' | 'za';
  mode?: 'categories' | 'results' | 'facets';
};
/** `packs` counts bought or free packs; `ours` says that assets made for our own games are among them too. */
export type BrowserCategory = BrowserNode & { count: number; samples: CatalogAsset[]; packs: number; ours?: true };

const visual = { id: 'visual', label: 'Visual' };
const audio = { id: 'audio', label: 'Audio' };
const animation = { id: 'animation', label: 'Animation' };
const vfx = { id: 'vfx', label: 'VFX' };
const pixel = { id: 'pixel', label: 'Pixel art' };
const lowPoly = { id: 'lowpoly', label: 'Low poly' };
const hd = { id: 'hd', label: 'HD' };
const flat = { id: 'flat2d', label: '2D' };
const threeD = { id: '3d', label: '3D' };
const families = loadFamilies();
const styles = new Map(families.flatMap(({ sets }) => sets.map((set) => [set.id, set] as const)));
const packSets = new Map([...styles.values()].flatMap((set) => set.packs.map(({ id }) => [id, set] as const)));
/** The packs of a curated set, wherever the browser files them. */
export const setPackIds = (id: string): string[] => styles.get(id)?.packs.map((pack) => pack.id) ?? [];
const taxonomySets = new Map([...packSets].map(([id, set]) => [id, set.id]));
const node = (id: string, label: string): BrowserNode => ({ id, label });
const humanize = (id: string) => id.replace(/[-_]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
const cache = new WeakMap<CatalogAsset, BrowserNode[]>();

function unclassifiedLook(asset: CatalogAsset): BrowserNode {
  return asset.kind === 'model' || asset.kind === 'animation' ? hd : flat;
}

function styleOf(asset: CatalogAsset, set: StyleSet | undefined): BrowserNode {
  const style = curatedStyleFamily(asset.pack.id, asset.style === 'any' ? undefined : asset.style);
  if (style === 'pixel-art' || style === 'isometric-2d' || set?.picker_families?.includes('pixel-art')) return pixel;
  // These packs remain low-poly geometry in the browser's broader taxonomy.
  if (style?.endsWith('-low-poly') || set?.legacy_families?.some((family) => family.endsWith('-low-poly')))
    return lowPoly;
  return style === 'photoreal' || style === 'stylized-3d' ? hd : unclassifiedLook(asset);
}

function visualCategory(asset: CatalogAsset): BrowserNode {
  const type = asset.type ?? '';
  if (asset.kind === 'ui-kit' || asset.kind === 'font') return node('ui', 'UI');
  if (asset.kind === 'effect') return node('effects', 'Effects');
  const sheet =
    asset.kind !== 'map' && asset.pack.id.startsWith('smallscaleint-')
      ? catalogTaxonomyEvidence(asset)?.subkind
      : undefined;
  if (sheet === 'character')
    return catalogTaxonomy(asset, taxonomySets).content === 'monsters'
      ? node('monsters', 'Monsters')
      : node('characters', 'Characters');
  if (sheet === 'environment') return node('environment', 'Environment');
  if (sheet === 'item') return node('items', 'Items');
  if (sheet === 'unknown') return node('other', 'Other');
  if (/^(monster|enemy|creature|boss|undead)s?$/.test(type)) return node('monsters', 'Monsters');
  if (/^(character|player|humanoid|npc|animal)s?$/.test(type)) return node('characters', 'Characters');
  if (asset.kind === 'map') return node('environment', 'Environment');
  if (/^(item|prop|weapon|furniture|accessory|equipment|collectible|vehicle)s?$/.test(type))
    return node('items', 'Items');
  if (asset.kind === 'tile' || /^(environment|building|terrain|nature|tileset|scenery)s?$/.test(type))
    return node('environment', 'Environment');
  return node('other', 'Other');
}

export function isBrowserAudio(asset: Pick<CatalogAsset, 'kind'>): boolean {
  return asset.kind === 'music' || asset.kind === 'sfx' || asset.kind === 'voice';
}

function audioPath(asset: CatalogAsset, pack: BrowserNode): BrowserNode[] {
  const type = asset.type ?? '';
  const ambience = /^(ambience|ambient|atmosphere)$/.test(type);
  const group = ambience
    ? node('ambience', 'Ambience')
    : asset.kind === 'music'
      ? node('music', 'Music')
      : asset.kind === 'voice'
        ? node('voice', 'Voices')
        : node('sfx', 'SFX');
  const category = (asset.kind === 'music' ? asset.genres?.[0] : type) || '';
  const genre = /^[a-z0-9][a-z0-9-_]{0,99}$/.test(category) ? category : 'other';
  return [audio, group, node(genre, humanize(genre)), pack];
}

function visualPath(asset: CatalogAsset, inheritedSet?: string): BrowserNode[] {
  const set = (inheritedSet && styles.get(inheritedSet)) || packSets.get(asset.pack.id);
  const family = set
    ? node(set.id, set.id === 'smallscaleint' ? 'SSI (SmallScaleInt)' : set.label)
    : node(asset.pack.id, asset.pack.title);
  return [visual, styleOf(asset, set), family, visualCategory(asset)];
}

/** Effects are filed by what they do, then pixel, 2D or 3D. A code library has no look of its own. */
function vfxPath(asset: CatalogAsset, inheritedSet?: string): BrowserNode[] | undefined {
  const group = vfxGroup(asset);
  if (!group) return;
  const path = [vfx, node(group.id, group.label)];
  if (asset.kind === 'tool') return path;
  const look = visualPath(asset, inheritedSet)[1];
  return [...path, look === lowPoly || look === hd ? threeD : look!, node(asset.pack.id, asset.pack.title)];
}

/** A card's ancestry comes from the resolved intake card and the curated compatibility sets. */
export function catalogBrowserPath(asset: CatalogAsset, inheritedSet?: string, cachePath = true): BrowserNode[] {
  const prior = cachePath ? cache.get(asset) : undefined;
  if (prior) return prior;
  const pack = node(asset.pack.id, asset.pack.title);
  const effect = isBrowserAudio(asset) ? undefined : vfxPath(asset, inheritedSet);
  let path: BrowserNode[];
  if (effect) path = effect;
  else if (isBrowserAudio(asset)) path = audioPath(asset, pack);
  else if (asset.kind === 'tool') path = [node('tools', 'Tools'), pack];
  else {
    path = visualPath(asset, inheritedSet);
    if (asset.kind === 'animation') {
      const type = asset.type ?? '';
      const category = /^(combat|attack)/.test(type)
        ? node('combat', 'Combat')
        : /^(move|movement|walk|run|locomotion)/.test(type)
          ? node('movement', 'Movement')
          : node('general', 'General');
      path = [animation, path[1]!, path[2]!, category];
    }
  }
  if (cachePath) cache.set(asset, path);
  return path;
}

export function browserViews(asset: CatalogAsset): readonly string[] {
  if (asset.id === ATLAS_COLLECTION_ID) return [];
  return catalogTaxonomy(asset, taxonomySets).views;
}

/** Keep saved pack paths working when curation moves a pack into a set. */
export function browserPathForQuery(asset: CatalogAsset, query: BrowserQuery, inheritedSet?: string): BrowserNode[] {
  const path = catalogBrowserPath(asset, inheritedSet);
  const [requestedBranch, requestedLook, requestedGroup, requestedContent] = query.path;
  if (path[0] === vfx && requestedBranch === visual.id && requestedGroup) {
    const saved = visualPath(asset, inheritedSet);
    if (requestedContent === 'effects' && saved[2]?.id === requestedGroup) return saved;
    return vfxAliases(asset, saved).find((alias) => query.path.every((id, i) => alias[i]?.id === id)) ?? path;
  }
  if (requestedGroup !== asset.pack.id || requestedBranch !== path[0]?.id) return path;
  return packPathForLook(asset, path, requestedLook);
}

/** Where a pack of nothing but effects sat under Visual, so links and ratings saved there still open it (#3931). */
function vfxAliases(asset: CatalogAsset, saved: BrowserNode[]): BrowserNode[][] {
  if (asset.kind === 'tool' || !isVfxPack(asset.pack.id)) return [];
  const set = packSets.get(asset.pack.id);
  const looks = new Set([saved[1]?.id, unclassifiedLook(asset).id]);
  const packAliases = [...looks].map((look) => packPathForLook(asset, saved, look)).filter((alias) => alias !== saved);
  return !set || set.packs.every(({ id }) => isVfxPack(id)) ? [saved, ...packAliases] : packAliases;
}

function packPathForLook(asset: CatalogAsset, path: BrowserNode[], requestedLook: string | undefined): BrowserNode[] {
  const [branch, look, group] = path;
  const pack = asset.pack;
  if (branch !== visual && branch !== animation) return path;
  const canonicalLook = look?.id === requestedLook;
  if (canonicalLook && (group?.id === pack.id || styles.has(pack.id))) return path;
  const aliasLook = canonicalLook ? look : unclassifiedLook(asset);
  return aliasLook?.id === requestedLook && aliasLook
    ? [branch, aliasLook, node(pack.id, pack.title), ...path.slice(3)]
    : path;
}

/** Third-level summaries also need the rows reachable through a legacy pack bookmark. */
export function browserPackAliases(asset: CatalogAsset, path: BrowserNode[]): BrowserNode[][] {
  if (path[0] === vfx) return vfxAliases(asset, visualPath(asset));
  if (path[0] !== visual && path[0] !== animation) return [];
  const looks = new Set([path[1]?.id, unclassifiedLook(asset).id]);
  return [...looks].map((look) => packPathForLook(asset, path, look)).filter((alias) => alias !== path);
}

export function browserMatches(asset: CatalogAsset, query: BrowserQuery, inheritedSet?: string): boolean {
  const path = browserPathForQuery(asset, query, inheritedSet);
  return (
    query.path.every((id, i) => path[i]?.id === id) &&
    (!query.view || (path[1]?.id === 'pixel' && browserViews(asset).includes(query.view)))
  );
}

export function browserCountOrder(a: BrowserNode, b: BrowserNode): number {
  const order = [
    'visual',
    'audio',
    'animation',
    'vfx',
    'pixel',
    'lowpoly',
    'hd',
    'flat2d',
    '3d',
    'music',
    'sfx',
    'ambience',
    'voice',
    'characters',
    'monsters',
    'environment',
    'items',
    'ui',
    'effects',
    'other',
    ...VFX_GROUP_IDS,
  ];
  const position = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? order.length : at;
  };
  return position(a.id) - position(b.id) || a.label.localeCompare(b.label);
}
