import { showcaseThumb } from '../../routes/catalogue/api';
import type { CatalogFamily } from '../../routes/new/catalog';
import { itemArtKey } from '../glass/asset-browser/AssetBrowserCards';
import { categoryTitle } from '../glass/asset-browser/category-title';
import type { AssetBrowserCategory, AssetBrowserItem, AssetBrowserScope } from '../glass/asset-browser/types';
import { asBrowserItem, type BrowserCategory } from './data';
import { categoryTaxonomyThumbnail, globalTaxonomyThumbnail, thumbnailTaxonomyPath } from './taxonomy-thumbnails';

const icons: Record<string, string> = {
  visual: 'art',
  audio: 'audio',
  animation: 'animation',
  vfx: 'effect',
  tools: 'adjust',
  pixel: 'sprite',
  lowpoly: 'model',
  hd: 'model',
  flat2d: 'sprite',
};

/** A whole category, reviewed as one thing. */
export function categoryItem(
  categoryPath: readonly string[],
  name: string,
  sample?: AssetBrowserItem,
): AssetBrowserItem & { categoryPath: readonly string[] } {
  return {
    id: `category:${categoryPath.join('/')}`,
    categoryPath,
    name,
    // The top categories show line icons, not pictures (#2538).
    image: categoryPath.length > 1 ? sample?.image : undefined,
    imageMode: sample?.imageMode,
    kind: icons[categoryPath.at(-1)!] ?? sample?.kind,
    // An album is a pack, and its generated art follows the pack.
    packId: categoryPath[0] === 'audio' ? categoryPath[3] : undefined,
  };
}

/** Packs name their vendor by its slug, such as `humble-audio`. */
export function artistName(vendor = ''): string {
  return categoryTitle(vendor.replaceAll('-', ' '));
}

type CategoryContext = {
  path: readonly string[];
  catalogue?: CatalogFamily[];
  taxonomy: unknown;
  revision: string;
  browseThumbnails: boolean;
  thumbnailPending: boolean;
  user?: string;
  game?: { id: string };
  scope: AssetBrowserScope;
  open(path: readonly string[]): void;
  /** How a whole category is rated and selected. */
  choices?(
    path: readonly string[],
    category: AssetBrowserCategory,
    item: AssetBrowserItem,
  ): Pick<AssetBrowserCategory, 'review' | 'selection'>;
};

function packCount({ packs, ours }: Pick<BrowserCategory, 'packs' | 'ours'>): string {
  if (ours && !packs) return 'Ours';
  return `${packs} ${packs === 1 ? 'pack' : 'packs'}${ours ? ' + ours' : ''}`;
}

export function browserCategory(category: BrowserCategory, context: CategoryContext): AssetBrowserCategory {
  const { path, catalogue, taxonomy, revision, browseThumbnails, thumbnailPending, user, game, scope, open, choices } =
    context;
  const samples = category.samples.map((asset) => asBrowserItem(asset));
  const sample = samples[0];
  const set = catalogue?.flatMap(({ sets }) => sets).find(({ id }) => id === category.id);
  const firstStop = set?.showcase?.stops[0];
  const scene = firstStop?.region?.posterUrl ?? firstStop?.tileFallbackUrl;
  // New Game lists the effects branch beside the categories of its look, but it still opens at the top.
  const categoryPath = category.id === 'vfx' ? [category.id] : [...path, category.id];
  const label = categoryTitle(category.label);
  const item = categoryItem(categoryPath, label, sample);
  const art = categoryPath.length > 1;
  const thumbnailPath = browseThumbnails ? thumbnailTaxonomyPath(categoryPath) : undefined;
  const shown: AssetBrowserCategory = {
    ...category,
    label,
    icon: item.kind,
    subtitle: packCount(category),
    thumb: art ? showcaseThumb(scene) : undefined,
    thumbnail:
      art && user && thumbnailPath
        ? game
          ? categoryTaxonomyThumbnail(taxonomy, game.id, scope, thumbnailPath)
          : globalTaxonomyThumbnail(taxonomy, categoryPath)
        : undefined,
    thumbnailRevision: revision,
    thumbnailPending: Boolean(art && thumbnailPath && thumbnailPending),
    images: samples.flatMap((item) => (art && item.image ? [{ src: item.image, mode: item.imageMode }] : [])),
    varied: !art,
    audio: art ? sample?.audio : undefined,
    artKey: art ? itemArtKey(item) : undefined,
    onClick: () => open(categoryPath),
  };
  return { ...shown, ...choices?.(categoryPath, shown, item) };
}

/** More than the widest row holds; the grid shows as many as fill one. */
const startingLimit = 16;

/** The catalogue's own representative assets, taking turns so every leading category shows first. */
export function startingAssets(categories: readonly BrowserCategory[]) {
  const rounds = Math.max(0, ...categories.map(({ samples }) => samples.length));
  const assets = new Map(
    Array.from({ length: rounds }, (_, round) => categories.flatMap(({ samples }) => samples.slice(round, round + 1)))
      .flat()
      .map((asset) => [asset.id, asset]),
  );
  return [...assets.values()].slice(0, startingLimit);
}
