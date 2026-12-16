import { useQuery } from '@tanstack/react-query';

import { Icon } from '../../components/Icon';
import { GlassOption, UsedInBadge } from '../../components/glass';
import { apiMediaProps } from '../../lib/api/origin';
import { setsForFamily, type CatalogFamily, type PickerFamily, type StyleChoice } from './catalog';
import { fetchAdjustUsage } from './adjust-catalog';
import type { Option } from './options';
import { SuggestedBadge } from './SuggestedBadge';

const FAMILY_ICONS: Record<string, string> = {
  'chunky-low-poly': 'lowpoly',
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
  onOpen,
}: {
  family: PickerFamily;
  sets: StyleChoice[];
  selected?: string;
  selectedPickerFamilyId?: string;
  suggestedBy?: Option;
  onOpen(): void;
}) {
  const packIds = [...new Set(sets.flatMap(({ packs }) => packs.map(({ id }) => id)))].sort();
  const usage = useQuery({
    queryKey: ['adjust-usage', packIds, true],
    queryFn: ({ signal }) => fetchAdjustUsage(packIds, true, signal),
    enabled: packIds.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const image = sets.flatMap(({ packs }) => packs).find(({ thumbnailUrl }) => thumbnailUrl)?.thumbnailUrl;
  return (
    <GlassOption
      data-style-family={family.id}
      label={family.label}
      aria-label={family.label}
      icon={image ? <img {...apiMediaProps(image)} alt="" /> : <Icon name={FAMILY_ICONS[family.id] ?? 'other'} />}
      selected={sets.some((set) => set.id === selected && (selectedPickerFamilyId ?? set.familyId) === family.id)}
      accent="info"
      material="look"
      badge={
        <>
          {suggestedBy && family.suggested && <SuggestedBadge genre={suggestedBy} />}
          {usage.data !== undefined && <UsedInBadge count={usage.data} />}
        </>
      }
      onClick={onOpen}
    />
  );
}
