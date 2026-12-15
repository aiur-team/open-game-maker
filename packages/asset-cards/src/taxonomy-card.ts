import { classifyTaxonomy } from './taxonomy.js';
import { smallscaleintCardContent } from './smallscaleint-content.js';
import { limezuModernView } from './limezu-modern-view.js';
import type { AssetCard } from '@ogm/contracts';
import type { ResolvedCard } from './types.js';

const cameraIds: Record<string, string> = {
  isometric: 'iso',
  'top-down': 'topdown',
  side: 'side',
  'third-person': 'follow',
  'first-person': 'fps',
};

/** Preserve both C3 describe fields and the pack importer's top-level metadata. */
export function taxonomyCardContext(
  card: {
    resolved: Pick<ResolvedCard['resolved'], 'style_family' | 'pov_fit'>;
    style_family?: string;
    cameras?: readonly string[];
  },
  collection?: { style_family?: string; cameras?: readonly string[] },
) {
  const styleFamily = card.resolved.style_family ?? card.style_family ?? collection?.style_family;
  const cameras = card.cameras ?? collection?.cameras ?? [];
  const pov = card.resolved.pov_fit ?? cameras.flatMap((camera) => (cameraIds[camera] ? [cameraIds[camera]!] : []));
  return { styleFamily, pov };
}

/** Repair the old generator's default on explicitly top-down SmallScaleInt packs. */
export function taxonomyView(
  view: string | undefined,
  pack: string,
  tool?: string,
  authored = false,
): string | undefined {
  if (
    !authored &&
    view === 'iso' &&
    pack.startsWith('smallscaleint-') &&
    /(?:^|-)top-?down(?:-|$)/u.test(pack) &&
    tool === 'smallscaleint-layout@0.1'
  )
    return 'topdown';
  return view;
}

export function taxonomyCardView(
  card: {
    sprite?: { drawn_view?: string };
    source?: { files: readonly { path: string; role?: string }[] };
    provenance?: Record<string, { by?: string; locked?: boolean; tool?: string } | undefined>;
  },
  pack: string,
  collection?: { collection_info?: { drawn_view?: string } },
): string | undefined {
  const originalView = collection?.collection_info?.drawn_view;
  const sourcePath = card.source?.files.find((file) => file.role === 'primary')?.path ?? card.source?.files[0]?.path;
  const collectionView = limezuModernView(pack, originalView, sourcePath);
  if (card.sprite?.drawn_view !== undefined) {
    const provenance = card.provenance?.['sprite.drawn_view'] ?? card.provenance?.sprite;
    const root = card.provenance?.['*'];
    const tool = root?.tool;
    const authored = !!provenance || !!root?.locked || (!!root?.by && root.by !== 'code');
    if (
      card.sprite.drawn_view === 'none' &&
      tool === 'limezu-source-cards@0.1' &&
      !authored &&
      (!originalView || originalView === 'topdown') &&
      collectionView === 'topdown'
    )
      return 'topdown';
    if (
      card.sprite.drawn_view === 'none' &&
      tool === 'gm-intake@0.1' &&
      !authored &&
      collectionView &&
      collectionView !== 'none'
    ) {
      return collectionView;
    }
    return taxonomyView(card.sprite.drawn_view, pack, tool, authored);
  }
  return collectionView;
}

/** Assign a newly ingested card using its own facts and permitted collection inheritance. */
export function cardTaxonomy(card: ResolvedCard, pack: string, fallbackSet?: string, collection?: AssetCard) {
  const { styleFamily, pov } = taxonomyCardContext(card, collection);
  return classifyTaxonomy({
    id: card.id,
    pack,
    kind: card.kind ?? '',
    subkind: smallscaleintCardContent(pack, card) ?? card.subkind,
    styleFamily,
    set: card.resolved.set ?? fallbackSet,
    pixelArt: card.image?.pixel_art,
    drawnView: taxonomyCardView(card, pack, collection),
    pov,
    genres: card.describe?.genre,
    moods: card.describe?.moods,
    keywords: card.describe?.keywords,
    subjects: card.describe?.objects,
    roles: card.describe?.roles,
    license: card.resolved.license,
  });
}
