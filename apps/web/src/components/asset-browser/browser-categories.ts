import { showcaseThumb } from '../../routes/catalogue/api';
import type { CatalogFamily } from '../../routes/new/catalog';
import { categoryTitle } from '../glass/asset-browser/category-title';
import type {
  AssetBrowserCategory,
  AssetBrowserItem,
  AssetBrowserReview,
  AssetBrowserScope,
} from '../glass/asset-browser/types';
import { asBrowserItem, type BrowserCategory } from './data';
import { categoryTaxonomyThumbnail, globalTaxonomyThumbnail, thumbnailTaxonomyPath } from './taxonomy-thumbnails';

const icons: Record<string, string> = {
  visual: 'art',
  audio: 'audio',
  animation: 'animation',
  tools: 'adjust',
  pixel: 'sprite',
  lowpoly: 'model',
  hd: 'model',
  flat2d: 'sprite',
};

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
  review?: (item: AssetBrowserItem) => AssetBrowserReview;
};

export function browserCategory(category: BrowserCategory, context: CategoryContext): AssetBrowserCategory {
  const { path, catalogue, taxonomy, revision, browseThumbnails, thumbnailPending, user, game, scope, open, review } =
    context;
  const samples = category.samples.map((asset) => asBrowserItem(asset));
  const sample = samples[0];
  const set = catalogue?.flatMap(({ sets }) => sets).find(({ id }) => id === category.id);
  const firstStop = set?.showcase?.stops[0];
  const scene = firstStop?.region?.posterUrl ?? firstStop?.tileFallbackUrl;
  const categoryPath = [...path, category.id];
  const label = categoryTitle(category.label);
  // The top categories show line icons, not pictures (#2538).
  const art = path.length > 0;
  const thumbnailPath = browseThumbnails ? thumbnailTaxonomyPath(categoryPath) : undefined;
  return {
    ...category,
    label,
    icon: icons[category.id] ?? sample?.kind,
    subtitle: category.packs === 1 ? '1 pack' : `${category.packs} packs`,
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
    waveform: art && sample?.audio ? (sample.audio.waveform ?? []) : undefined,
    review: review?.({
      id: `category:${categoryPath.join('/')}`,
      categoryPath,
      name: label,
      image: art ? sample?.image : undefined,
      kind: icons[category.id] ?? sample?.kind,
    }),
    onClick: () => open(categoryPath),
  };
}

/** Use the catalogue's own representative asset for each leading visual category. */
export function startingAssets(categories: readonly BrowserCategory[]) {
  const assets = new Map(categories.flatMap(({ samples }) => samples.slice(0, 1)).map((asset) => [asset.id, asset]));
  return [...assets.values()].slice(0, 3);
}
