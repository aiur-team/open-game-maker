import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { LookTile } from '../../components/glass';
import { globalTaxonomyThumbnail } from '../../components/asset-browser/taxonomy-thumbnails';
import { useBrowserThumbnails } from '../../components/asset-browser/use-browser-thumbnails';
import { apiMediaProps } from '../../lib/api/origin';
import { useSession } from '../../lib/api/session';
import { showcaseThumb } from '../catalogue/api';
import { initialVisualPath, setsForFamily, type CatalogFamily, type PickerFamily, type StyleChoice } from './catalog';
import type { Option } from './options';
import { SuggestedBadge } from './SuggestedBadge';

const FAMILY_ICONS: Record<string, string> = {
  'chunky-low-poly': 'lowpoly',
  'pixel-art': 'bit16',
  'flat-cartoon': 'cartoon',
  'isometric-2d': 'iso',
  sketch: 'edit',
};
/* NgLook board image classes: pixel art is shown pixelated and contained, the low-poly model contained. */
const FAMILY_IMAGE_CLASS: Record<string, string> = { 'pixel-art': 'px', 'chunky-low-poly': 'mdl' };

export function FamilyStep({
  families,
  catalog,
  selected,
  selectedPickerFamilyId,
  suggestedTags,
  suggestedBy,
  onOpen,
}: {
  families: PickerFamily[];
  catalog: CatalogFamily[];
  selected?: string;
  selectedPickerFamilyId?: string;
  suggestedTags: readonly string[];
  suggestedBy?: Option;
  onOpen(id: string): void;
}) {
  const user = useSession().data?.user.id;
  const [thumbnails] = useBrowserThumbnails({
    user,
    scope: 'allowed',
    path: [],
    surface: 'look',
    hasResults: false,
  });
  const familyOrder = ['isometric-2d', 'pixel-art', 'chunky-low-poly', 'flat-cartoon', 'sketch'];
  const rank = (id: string) => (familyOrder.indexOf(id) === -1 ? familyOrder.length : familyOrder.indexOf(id));
  return [...families]
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || rank(a.id) - rank(b.id))
    .map((family) => (
      <LookChoice
        key={family.id}
        family={family}
        sets={setsForFamily(catalog, family.id, suggestedTags)}
        selected={selected}
        selectedPickerFamilyId={selectedPickerFamilyId}
        suggestedBy={suggestedBy}
        thumbnails={thumbnails.data}
        thumbnailRevision={thumbnails.dataUpdatedAt}
        onOpen={() => onOpen(family.id)}
      />
    ));
}

function LookChoice({
  family,
  sets,
  selected,
  selectedPickerFamilyId,
  suggestedBy,
  thumbnails,
  thumbnailRevision,
  onOpen,
}: {
  family: PickerFamily;
  sets: StyleChoice[];
  selected?: string;
  selectedPickerFamilyId?: string;
  suggestedBy?: Option;
  thumbnails: unknown;
  thumbnailRevision: number;
  onOpen(): void;
}) {
  const [failures, setFailures] = useState<{ revision: number; images: string[] }>();
  const failedImages = failures?.revision === thumbnailRevision ? failures.images : [];
  const packCount = new Set(sets.flatMap(({ packs }) => packs.map(({ id }) => id))).size;
  const ownSets = sets.filter((set) => set.familyId === family.id);
  const artSets = [...ownSets, ...sets.filter((set) => set.familyId !== family.id)];
  const images = artSets.flatMap((set) => {
    const stop = set.showcase?.stops[0];
    const scene = showcaseThumb(stop?.region?.posterUrl ?? stop?.tileFallbackUrl);
    const paths = [
      initialVisualPath(set.familyId),
      ...['pixel', 'lowpoly', 'flat2d', 'hd', 'unknown'].map((id) => ['visual', id]),
    ].filter((path) => path.length > 1);
    return [
      scene,
      ...set.packs.flatMap((pack) => [
        ...paths.map((path) => globalTaxonomyThumbnail(thumbnails, [...path, pack.id])),
        pack.thumbnailUrl ? { src: pack.thumbnailUrl } : undefined,
      ]),
    ];
  });
  const image = images
    .flatMap((candidate) =>
      candidate && 'src2x' in candidate && candidate.src2x ? [candidate, { src: candidate.src }] : [candidate],
    )
    .find((candidate) => candidate && !failedImages.includes(imageKey(candidate)));
  const packCountLabel = `${packCount} ${packCount === 1 ? 'pack' : 'packs'}`;
  return (
    <LookTile
      data-style-family={family.id}
      label={family.label}
      aria-label={family.label}
      aria-description={packCountLabel}
      art={
        <>
          {image ? (
            <img
              {...apiMediaProps(image.src)}
              srcSet={'src2x' in image && image.src2x ? `${image.src} 1x, ${image.src2x} 2x` : undefined}
              alt=""
              className={FAMILY_IMAGE_CLASS[family.id]}
              style={family.id === 'sketch' ? { objectPosition: '50% 30%' } : undefined}
              onError={() =>
                setFailures((failed) => ({
                  revision: thumbnailRevision,
                  images: [...(failed?.revision === thumbnailRevision ? failed.images : []), imageKey(image)],
                }))
              }
            />
          ) : (
            <Icon name={FAMILY_ICONS[family.id] ?? 'other'} />
          )}
          {suggestedBy && family.suggested && <SuggestedBadge genre={suggestedBy} />}
          <span className="ngames" aria-label={packCountLabel}>
            {packCount}
          </span>
        </>
      }
      selected={sets.some((set) => set.id === selected && (selectedPickerFamilyId ?? set.familyId) === family.id)}
      onClick={onOpen}
    />
  );
}

function imageKey(image: { src: string; src2x?: string }): string {
  return `${image.src} ${image.src2x ?? ''}`;
}
