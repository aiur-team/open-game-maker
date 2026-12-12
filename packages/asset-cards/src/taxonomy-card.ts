import { classifyTaxonomy } from './taxonomy.js';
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

export function taxonomyCardView(card: ResolvedCard, pack: string, collection?: AssetCard): string | undefined {
  if (card.sprite?.drawn_view !== undefined) {
    const provenance = card.provenance?.['sprite.drawn_view'] ?? card.provenance?.sprite;
    return taxonomyView(
      card.sprite.drawn_view,
      pack,
      card.provenance?.['*']?.tool,
      provenance?.locked === true || provenance?.by === 'human',
    );
  }
  return collection?.collection_info?.drawn_view;
}

/** Assign a newly ingested card using its own facts and permitted collection inheritance. */
export function cardTaxonomy(card: ResolvedCard, pack: string, fallbackSet?: string, collection?: AssetCard) {
  const { styleFamily, pov } = taxonomyCardContext(card, collection);
  return classifyTaxonomy({
    id: card.id,
    pack,
    kind: card.kind ?? '',
    subkind: card.subkind,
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
