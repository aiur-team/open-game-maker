import { useMemo, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ScopeChoices } from '@ogm/contracts';

import {
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassFontPreview,
  GlassFontStyles,
  GlassFontTile,
  GlassSegmented,
} from '../../components/glass';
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
const fontSlots = [
  { value: 'title', label: 'Title' },
  { value: 'gameText', label: 'Game text' },
] as const;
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
  const [activeSlot, setActiveSlot] = useState<Slot>('title');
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
        title={title}
        subtitle={subtitle}
        image={background}
        titleStyle={fontStyle(titleFamily, value.title)}
        subtitleStyle={fontStyle(textFamily, value.gameText)}
      />
      {fonts.isPending ? (
        <p role="status">Loading fonts…</p>
      ) : fonts.isError ? (
        <p role="alert">
          Fonts are unavailable. <GlassButton onClick={() => void fonts.refetch()}>Retry</GlassButton>
        </p>
      ) : groups.length === 0 ? (
        <p role="status">No usable fonts are available.</p>
      ) : (
        <div className="new-font-browser">
          <div className="new-font-slot-control">
            <GlassSegmented
              label="Font to edit"
              value={activeSlot}
              options={fontSlots}
              onValueChange={(slot) => setActiveSlot(slot === 'gameText' ? 'gameText' : 'title')}
            />
          </div>
          <div className="new-font-sections">
            {fontSlots.map(({ value: slot, label }) => (
              <FontSection
                key={slot}
                slot={slot}
                label={label}
                active={slot === activeSlot}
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
        </div>
      )}
    </div>
  );
}

function FontSection({
  slot,
  label,
  active,
  sample,
  groups,
  value,
  onChange,
}: {
  slot: Slot;
  label: string;
  active: boolean;
  sample: string;
  groups: FontGroup[];
  value?: FontSelection;
  onChange(value: FontSelection): void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const group = groups.find(({ faces }) => faces.some(({ id }) => id === value?.assetId));
  const boldChoice = group && value && changeFontStyle(group, value, { bold: !value.bold });
  const italicChoice = group && value && changeFontStyle(group, value, { italic: !value.italic });
  const filtered = filterFontGroups(groups, query, category);
  const showBold =
    slot === 'gameText' || !value || Boolean(group && filtered.includes(group) && (value.bold || boldChoice));
  return (
    <section className="new-font-section" data-active={active} aria-label={`${label} font`}>
      <div className="new-font-label" data-has-styles={showBold}>
        <span className="new-font-label-text">
          <CatalogueIcon name={slot === 'title' ? 'fontTitle' : 'fontText'} size={14} />
          {label}
        </span>
        {showBold && (
          <GlassFontStyles
            label={label}
            bold={{
              pressed: value?.bold ?? false,
              onClick: boldChoice && (() => onChange(boldChoice)),
            }}
            italic={
              slot === 'gameText'
                ? {
                    pressed: value?.italic ?? false,
                    onClick: italicChoice && (() => onChange(italicChoice)),
                  }
                : undefined
            }
          />
        )}
      </div>
      <CatalogueSearch
        clearLabel={`Clear ${label.toLowerCase()} font search`}
        searchLabel={`Search ${label.toLowerCase()} fonts`}
        dictateLabel={`Dictate ${label.toLowerCase()} font search`}
        value={query}
        onChange={setQuery}
      />
      <div className="new-font-categories" role="group" aria-label={`Filter ${label.toLowerCase()} fonts`}>
        {categories.map((item) => (
          <CatalogueChip
            key={item}
            selected={category === item}
            outlined
            onClick={() => setCategory(category === item ? undefined : item)}
          >
            {capitalize(item)}
          </CatalogueChip>
        ))}
      </div>
      {filtered.length ? (
        <div className="new-font-grid">
          {filtered.map((item) => (
            <FontTile
              key={item.key}
              group={item}
              sample={sample}
              selection={group?.key === item.key ? value : undefined}
              onSelect={onChange}
            />
          ))}
        </div>
      ) : (
        <p role="status">No fonts match this search.</p>
      )}
    </section>
  );
}

function FontTile({
  group,
  sample,
  selection,
  onSelect,
}: {
  group: FontGroup;
  sample: string;
  selection?: FontSelection;
  onSelect(choice: FontSelection): void;
}) {
  const choice = selection ?? selectFontGroup(group);
  const face: FontAsset | undefined = group.faces.find(({ id }) => id === choice?.assetId);
  const family = useFontPreview(face?.previews.source, fontWeightRange(face), fontFaceStyle(face));
  const licence = face && assetLicence(face);
  const openFontLicense = face && /^(?:SIL-)?OFL(?:-|$)/i.test(face.license);
  return (
    <GlassFontTile
      name={group.family}
      sample={sample}
      sampleStyle={fontStyle(family, choice)}
      detail={group.categories[0] ? capitalize(group.categories[0]) : group.pack.title}
      licence={licence === 'In-game' && openFontLicense ? 'OFL' : licence}
      openFontLicense={openFontLicense}
      selected={Boolean(selection)}
      onSelect={() => {
        if (choice) onSelect(choice);
      }}
    />
  );
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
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
