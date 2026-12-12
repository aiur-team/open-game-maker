import { useMemo, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ScopeChoices } from '@ogm/contracts';

import { CatalogueSearch, GlassButton, GlassFontPreview, GlassFontTile } from '../../components/glass';
import { assetLicence } from '../catalogue/licence';
import {
  changeFontStyle,
  fetchFontAssets,
  filterFontGroups,
  groupFontAssets,
  selectFontGroup,
  type FontAsset,
  type FontGroup,
  type FontSelection,
} from './font-catalog';
import { useFontPreview } from './useFontPreview';
import './fonts-step.css';

type FontChoices = NonNullable<ScopeChoices['fonts']>;
type Slot = 'title' | 'gameText';
const categories = ['serif', 'sans', 'display', 'pixel', 'handwritten', 'blackletter', 'monospace'];

export function FontsStep({
  title,
  subtitle,
  background,
  allowAiGenerated = true,
  value,
  onChange,
  onFontProvenance,
}: {
  title: string;
  subtitle: string;
  background?: string | null;
  allowAiGenerated?: boolean;
  value: FontChoices;
  onChange(value: FontChoices): void;
  onFontProvenance?(asset: FontAsset): void;
}) {
  const fonts = useQuery({
    queryKey: ['catalog', 'fonts', allowAiGenerated],
    queryFn: ({ signal }) => fetchFontAssets(signal, allowAiGenerated),
    retry: false,
  });
  const groups = useMemo(() => groupFontAssets(fonts.data ?? []), [fonts.data]);
  const selectedFace = (selection: FontSelection | undefined) =>
    fonts.data?.find(({ id }) => id === selection?.assetId);
  const titleFace = selectedFace(value.title);
  const textFace = selectedFace(value.gameText);
  const titleFamily = useFontPreview(titleFace?.previews.source, fontWeightRange(titleFace), fontFaceStyle(titleFace));
  const textFamily = useFontPreview(textFace?.previews.source, fontWeightRange(textFace), fontFaceStyle(textFace));
  return (
    <div className="new-fonts">
      <GlassFontPreview
        appearance="new-game"
        title={title}
        subtitle={subtitle}
        image={background}
        titleStyle={fontStyle(titleFamily, value.title)}
        subtitleStyle={fontStyle(textFamily, value.gameText)}
      />
      {fonts.isPending ? (
        <p>Loading fonts…</p>
      ) : fonts.isError ? (
        <p role="alert">
          Fonts are unavailable. <GlassButton onClick={() => void fonts.refetch()}>Retry</GlassButton>
        </p>
      ) : groups.length === 0 ? (
        <p>No usable fonts are available.</p>
      ) : (
        <div className="new-font-sections">
          {(['title', 'gameText'] as const).map((slot) => (
            <FontSection
              key={slot}
              slot={slot}
              sample={slot === 'title' ? title : subtitle}
              groups={groups}
              value={value[slot]}
              onChange={(choice) => {
                const face = fonts.data?.find(({ id }) => id === choice.assetId);
                if (face) onFontProvenance?.(face);
                onChange({ ...value, [slot]: choice });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function FontSection({
  slot,
  sample,
  groups,
  value,
  onChange,
}: {
  slot: Slot;
  sample: string;
  groups: FontGroup[];
  value?: FontSelection;
  onChange(value: FontSelection): void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const label = slot === 'title' ? 'Title' : 'Game text';
  const group = groups.find(({ faces }) => faces.some(({ id }) => id === value?.assetId));
  const setStyle = (patch: Partial<Pick<FontSelection, 'bold' | 'italic'>>) => {
    if (!group || !value) return;
    const next = changeFontStyle(group, value, patch);
    if (next) onChange(next);
  };
  const filtered = filterFontGroups(groups, query, category);
  return (
    <section className="new-font-section" aria-label={`${label} font`}>
      <div className="new-font-label">
        {label}
        <span className="new-font-styles" role="group" aria-label={`${label} font style`}>
          <GlassButton
            aria-label={`Bold ${label}`}
            aria-pressed={value?.bold ?? false}
            disabled={!group || !value || !changeFontStyle(group, value, { bold: !value.bold })}
            onClick={() => setStyle({ bold: !value?.bold })}
          >
            <b>B</b>
          </GlassButton>
          {slot === 'gameText' && (
            <GlassButton
              aria-label={`Italic ${label}`}
              aria-pressed={value?.italic ?? false}
              disabled={!group || !value || !changeFontStyle(group, value, { italic: !value.italic })}
              onClick={() => setStyle({ italic: !value?.italic })}
            >
              <i>I</i>
            </GlassButton>
          )}
        </span>
      </div>
      <CatalogueSearch
        searchLabel={`Search ${label.toLowerCase()} fonts`}
        dictateLabel={`Dictate ${label.toLowerCase()} font search`}
        value={query}
        onChange={setQuery}
      />
      <div className="new-font-categories" role="group" aria-label={`Filter ${label.toLowerCase()} fonts`}>
        {categories.map((item) => (
          <GlassButton
            key={item}
            aria-pressed={category === item}
            onClick={() => setCategory(category === item ? undefined : item)}
          >
            {item}
          </GlassButton>
        ))}
      </div>
      {filtered.length ? (
        <div className="new-font-grid">
          {filtered.map((item) => (
            <FontTile
              key={item.key}
              group={item}
              sample={sample}
              selected={group?.key === item.key}
              onSelect={() => {
                const choice = selectFontGroup(item);
                if (choice) onChange(choice);
              }}
            />
          ))}
        </div>
      ) : (
        <p>No fonts match this search.</p>
      )}
    </section>
  );
}

function FontTile({
  group,
  sample,
  selected,
  onSelect,
}: {
  group: FontGroup;
  sample: string;
  selected: boolean;
  onSelect(): void;
}) {
  const choice = selectFontGroup(group);
  const face: FontAsset | undefined = group.faces.find(({ id }) => id === choice?.assetId);
  const family = useFontPreview(face?.previews.source, fontWeightRange(face), fontFaceStyle(face));
  return (
    <GlassFontTile
      appearance="new-game"
      name={group.family}
      sample={sample}
      sampleStyle={fontStyle(family, choice)}
      detail={group.categories[0] ?? group.pack.title}
      licence={face && assetLicence(face)}
      openFontLicense={face && /^(?:SIL-)?OFL(?:-|$)/i.test(face.license)}
      selected={selected}
      onSelect={onSelect}
    />
  );
}

function fontWeightRange(face: FontAsset | undefined): string {
  return face?.font.weight_range?.join(' ') ?? String(face?.font.weight ?? 400);
}

function fontFaceStyle(face: FontAsset | undefined): string {
  return face?.font.italic ? 'italic' : 'normal';
}

function fontStyle(family: string | undefined, selection?: FontSelection): CSSProperties | undefined {
  return family
    ? {
        fontFamily: `"${family}"`,
        fontWeight: selection?.bold ? 700 : 400,
        fontStyle: selection?.italic ? 'italic' : 'normal',
        fontSynthesis: 'none',
      }
    : undefined;
}
