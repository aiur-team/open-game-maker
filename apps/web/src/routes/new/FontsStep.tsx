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
import { useFontWindow } from './useFontWindow';
import { useVisibleFont } from './useVisibleFont';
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
  const [partial, setPartial] = useState<{ allowAiGenerated: boolean; assets: FontAsset[] }>();
  const fonts = useQuery({
    queryKey: ['catalog', 'fonts', allowAiGenerated],
    queryFn: ({ signal }) =>
      fetchFontAssets(signal, allowAiGenerated, (assets) => {
        setPartial((previous) => {
          const existing = previous?.allowAiGenerated === allowAiGenerated ? previous.assets : [];
          const merged = new Map(existing.map((asset) => [asset.id, asset]));
          for (const asset of assets) merged.set(asset.id, asset);
          return { allowAiGenerated, assets: [...merged.values()] };
        });
      }),
    retry: false,
  });
  // Only completed fetches enter React Query's cache. Partial pages must not become a fresh cache hit on remount.
  const assets = fonts.data ?? (partial?.allowAiGenerated === allowAiGenerated ? partial.assets : undefined);
  const groups = useMemo(() => groupFontAssets(assets ?? []), [assets]);
  const selectedFace = (selection: FontSelection | undefined) => assets?.find(({ id }) => id === selection?.assetId);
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
      {fonts.isPending && !assets?.length ? (
        <p role="status">Loading fonts…</p>
      ) : fonts.isError && !assets?.length ? (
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
            {fonts.isError && (
              <p className="new-font-error" role="alert">
                Some fonts are unavailable. <GlassButton onClick={() => void fonts.refetch()}>Retry</GlassButton>
              </p>
            )}
            {fontSlots.map(({ value: slot, label }) => (
              <FontSection
                key={slot}
                slot={slot}
                label={label}
                active={slot === activeSlot}
                sample={slot === 'title' ? title : subtitle}
                groups={groups}
                loadingMore={fonts.isFetching}
                value={value[slot]}
                onChange={(choice) => {
                  const face = assets?.find(({ id }) => id === choice.assetId);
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
  loadingMore,
  value,
  onChange,
}: {
  slot: Slot;
  label: string;
  active: boolean;
  sample: string;
  groups: FontGroup[];
  loadingMore: boolean;
  value?: FontSelection;
  onChange(value: FontSelection): void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const group = groups.find(({ faces }) => faces.some(({ id }) => id === value?.assetId));
  const boldChoice = group && value && changeFontStyle(group, value, { bold: !value.bold });
  const italicChoice = group && value && changeFontStyle(group, value, { italic: !value.italic });
  const filtered = filterFontGroups(groups, query, category);
  const { count, sentinel } = useFontWindow(filtered.length, JSON.stringify([query, category]));
  const visible = filtered.slice(0, count);
  const pinned = filtered.slice(count).filter((item) => item.key === focused || item.key === group?.key);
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
        <div
          className="new-font-grid"
          role="region"
          aria-label={`${label} choices`}
          aria-busy={loadingMore}
          aria-description={`Showing ${visible.length + pinned.length} of ${filtered.length} loaded fonts${
            loadingMore ? '; more fonts are loading' : ''
          }${count < filtered.length ? '; scroll to show more' : ''}.`}
          tabIndex={0}
        >
          {[...visible, ...pinned].map((item) => (
            <FontTile
              key={item.key}
              group={item}
              sample={sample}
              selection={group?.key === item.key ? value : undefined}
              onSelect={onChange}
              onFocus={() => setFocused(item.key)}
            />
          ))}
          {count < filtered.length && (
            <span ref={sentinel} aria-hidden="true" data-font-more="" style={{ height: 1 }} />
          )}
        </div>
      ) : (
        <p role="status">{loadingMore ? 'Loading more fonts…' : 'No fonts match this search.'}</p>
      )}
    </section>
  );
}

function FontTile({
  group,
  sample,
  selection,
  onSelect,
  onFocus,
}: {
  group: FontGroup;
  sample: string;
  selection?: FontSelection;
  onSelect(choice: FontSelection): void;
  onFocus(): void;
}) {
  const choice = selection ?? selectFontGroup(group);
  const face: FontAsset | undefined = group.faces.find(({ id }) => id === choice?.assetId);
  const { ref, visible } = useVisibleFont();
  const family = useFontPreview(
    visible ? face?.previews.source : undefined,
    fontWeightRange(face),
    fontFaceStyle(face),
  );
  const licence = face && assetLicence(face);
  const openFontLicense = face && /^(?:SIL-)?OFL(?:-|$)/i.test(face.license);
  const restriction = [
    openFontLicense && licence === 'NoAI' ? 'No AI reference or vision input' : undefined,
    family === null ? 'Font preview unavailable' : undefined,
  ]
    .filter(Boolean)
    .join('; ');
  return (
    <GlassFontTile
      ref={ref}
      name={group.family}
      sample={family === null ? 'No preview' : sample}
      sampleStyle={fontStyle(family, choice)}
      detail={group.categories[0] ? capitalize(group.categories[0]) : group.pack.title}
      licence={openFontLicense && (licence === 'In-game' || licence === 'NoAI') ? 'OFL' : licence}
      openFontLicense={openFontLicense}
      restriction={restriction || undefined}
      selected={Boolean(selection)}
      onFocus={onFocus}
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

function fontStyle(family: string | null | undefined, selection?: FontSelection): CSSProperties | undefined {
  return family
    ? {
        fontFamily: `"${family}"`,
        fontWeight: selection?.bold ? 700 : 400,
        fontStyle: selection?.italic ? 'italic' : 'normal',
        fontSynthesis: 'none',
      }
    : undefined;
}
