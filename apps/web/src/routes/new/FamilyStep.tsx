import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { LookTile } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { pickedLook, type CatalogFamily, type PickerFamily } from './catalog';
import type { Option } from './options';
import { SuggestedBadge } from './SuggestedBadge';

const FAMILY_ICONS: Record<string, string> = {
  'chunky-low-poly': 'lowpoly',
  'detailed-low-poly': 'lowpoly',
  'stylized-3d': 'lowpoly',
  photoreal: 'other',
  'pixel-art': 'bit16',
  'flat-cartoon': 'cartoon',
  'isometric-2d': 'iso',
  sketch: 'edit',
};

export function FamilyStep({
  families,
  catalog,
  selected,
  selectedPickerFamilyId,
  suggestedBy,
  catalogRevision = 0,
  onOpen,
}: {
  families: PickerFamily[];
  catalog: CatalogFamily[];
  selected?: string;
  selectedPickerFamilyId?: string;
  suggestedBy?: Option;
  catalogRevision?: number;
  onOpen(id: string): void;
}) {
  const picked = pickedLook(catalog, selected, selectedPickerFamilyId);
  return families.map((family) => (
    <LookChoice
      key={family.id}
      family={family}
      selected={picked?.id === family.id}
      pack={picked?.id === family.id ? picked.setLabel : undefined}
      suggestedBy={suggestedBy}
      catalogRevision={catalogRevision}
      onOpen={() => onOpen(family.id)}
    />
  ));
}

function LookChoice({
  family,
  selected,
  pack,
  suggestedBy,
  catalogRevision,
  onOpen,
}: {
  family: PickerFamily;
  selected: boolean;
  /** The chosen pack of the chosen style (#5181). */
  pack?: string;
  suggestedBy?: Option;
  catalogRevision: number;
  onOpen(): void;
}) {
  const [failure, setFailure] = useState<{ image: string; revision: number }>();
  const image = family.thumbnail?.url ?? `/api/catalog/style-families/${encodeURIComponent(family.id)}/thumbnail`;
  const packCountLabel = `${family.packCount} ${family.packCount === 1 ? 'pack' : 'packs'}`;
  return (
    <LookTile
      data-style-family={family.id}
      label={pack ? `${family.label} · ${pack}` : family.label}
      aria-label={family.label}
      aria-description={pack ? `${pack}, ${packCountLabel}` : packCountLabel}
      art={
        <>
          {failure?.image === image && failure.revision === catalogRevision ? (
            <Icon name={FAMILY_ICONS[family.id] ?? 'other'} />
          ) : (
            <img {...apiMediaProps(image)} alt="" onError={() => setFailure({ image, revision: catalogRevision })} />
          )}
          {suggestedBy && family.suggested && <SuggestedBadge genre={suggestedBy} />}
          {family.packCount > 0 && (
            <span className="ngames" aria-label={packCountLabel}>
              {family.packCount}
            </span>
          )}
        </>
      }
      selected={selected}
      onClick={onOpen}
    />
  );
}
