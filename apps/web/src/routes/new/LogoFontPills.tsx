import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { CatalogueChip } from '../../components/glass';
import { fetchFontAssets, groupFontAssets, selectFontGroup, type FontAsset } from './font-catalog';
import type { LogoFontFeedback } from './new-game-logo';
import { useFontPreview } from './useFontPreview';

/** Kevin, 2026-12-19: "make font choices appear as pills"; each pill is drawn in its own face, as the font cards are. */
export function LogoFontPills({
  value,
  onChange,
}: {
  value: LogoFontFeedback;
  onChange(fonts: LogoFontFeedback): void;
}) {
  const fonts = useQuery({
    queryKey: ['catalog', 'fonts', true],
    queryFn: ({ signal }) => fetchFontAssets(signal),
    retry: false,
  });
  const choices = useMemo(() => {
    const faces = fonts.data ?? [];
    return groupFontAssets(faces).flatMap((group) => {
      const face = faces.find(({ id }) => id === selectFontGroup(group)?.assetId);
      return face ? [{ face, label: group.family }] : [];
    });
  }, [fonts.data]);
  if (!choices.length) return null;
  return (
    <div className="new-logo-font-pills" role="group" aria-label="Fonts">
      {choices.map(({ face, label }) => (
        <FontPill
          key={face.id}
          face={face}
          label={label}
          selected={value.like?.id === face.id}
          onToggle={() => onChange({ ...value, like: value.like?.id === face.id ? undefined : { id: face.id, label } })}
        />
      ))}
    </div>
  );
}

function FontPill({
  face,
  label,
  selected,
  onToggle,
}: {
  face: FontAsset;
  label: string;
  selected: boolean;
  onToggle(): void;
}) {
  const family = useFontPreview(
    face.previews.source,
    face.font.weight_range?.join(' ') ?? String(face.font.weight ?? 400),
    face.font.italic ? 'italic' : 'normal',
  );
  return (
    <CatalogueChip
      selected={selected}
      outlined
      style={family ? { fontFamily: `"${family}"`, fontSynthesis: 'none' } : undefined}
      onClick={onToggle}
    >
      {label}
    </CatalogueChip>
  );
}
