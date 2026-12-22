import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ScopeChoices } from '@ogm/contracts';

import {
  FontsBoardPreview,
  FontsBoardScreen,
  FontsBoardSearch,
  FontsBoardSection,
  FontsBoardStyles,
  FontsBoardTabs,
  FontsBoardTile,
  GlassButton,
} from '../../components/glass';
import {
  changeFontStyle,
  defaultFontSelection,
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
import { useNearViewport } from '../../lib/useNearViewport';

type FontChoices = NonNullable<ScopeChoices['fonts']>;
type Slot = 'title' | 'gameText';
const fontSlots = [
  { value: 'title', label: 'Title' },
  { value: 'gameText', label: 'Game text' },
] as const;
const categories = ['serif', 'sans', 'display', 'pixel', 'handwritten', 'blackletter', 'monospace'].map((value) => ({
  value,
  label: capitalize(value),
}));

export function FontsStep({
  title,
  subtitle,
  background,
  allowAiGenerated = true,
  value,
  onChange,
  onFontProvenance,
  step,
  total,
  onBack,
  onSkip,
  onNext,
}: {
  step: number;
  total: number;
  onBack(): void;
  onSkip(): void;
  onNext(): void;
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
  const complete = !fonts.isFetching;
  // Open with the board's picks (NgFonts.dc.html: Cinzel title, Alegreya game text) once they can be resolved.
  useEffect(() => {
    const title = value.title ?? defaultFontSelection(groups, 'title', complete);
    const gameText = value.gameText ?? defaultFontSelection(groups, 'gameText', complete);
    if (title !== value.title || gameText !== value.gameText) onChange({ ...value, title, gameText });
  }, [groups, complete, value, onChange]);
  const ready = !(fonts.isPending && !assets?.length) && !(fonts.isError && !assets?.length) && groups.length > 0;
  return (
    <FontsBoardScreen
      title="Fonts"
      step={step}
      total={total}
      slot={ready ? activeSlot : undefined}
      onSlot={setActiveSlot}
      onBack={onBack}
      onSkip={onSkip}
      onNext={onNext}
      preview={
        <FontsBoardPreview
          title={title}
          subtitle={subtitle}
          image={background}
          titleStyle={fontStyle(titleFamily, value.title)}
          subtitleStyle={fontStyle(textFamily, value.gameText)}
        />
      }
    >
      {fonts.isPending && !assets?.length ? (
        <p className="ngf-state" role="status">
          Loading fonts…
        </p>
      ) : fonts.isError && !assets?.length ? (
        <p className="ngf-state" role="alert">
          Fonts are unavailable. <GlassButton onClick={() => void fonts.refetch()}>Retry</GlassButton>
        </p>
      ) : groups.length === 0 ? (
        <p className="ngf-state" role="status">
          No usable fonts are available.
        </p>
      ) : (
        <>
          {fonts.isError && (
            <p className="ngf-state" role="alert">
              Some fonts are unavailable. <GlassButton onClick={() => void fonts.refetch()}>Retry</GlassButton>
            </p>
          )}
          {fontSlots.map(({ value: slot, label }) => (
            <FontSection
              key={slot}
              slot={slot}
              label={label}
              active={slot === activeSlot}
              sample={slot === 'title' ? title : (subtitle.split(', ')[0] ?? subtitle)}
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
        </>
      )}
    </FontsBoardScreen>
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
  const filtered = filterFontGroups(groups, query, category, slot);
  const { count, sentinel } = useFontWindow(filtered.length, JSON.stringify([query, category]));
  const visible = filtered.slice(0, count);
  const pinned = filtered.slice(count).filter((item) => item.key === focused || item.key === group?.key);
  const showBold =
    slot === 'gameText' || !value || Boolean(group && filtered.includes(group) && (value.bold || boldChoice));
  return (
    <FontsBoardSection
      slot={slot}
      label={label}
      active={active}
      styles={
        showBold && (
          <FontsBoardStyles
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
        )
      }
    >
      <FontsBoardSearch
        clearLabel={`Clear ${label.toLowerCase()} font search`}
        searchLabel={`Search ${label.toLowerCase()} fonts`}
        dictateLabel={`Dictate ${label.toLowerCase()} font search`}
        value={query}
        onChange={setQuery}
      />
      <FontsBoardTabs
        label={`Filter ${label.toLowerCase()} fonts`}
        options={categories}
        value={category}
        onChange={setCategory}
      />
      {filtered.length ? (
        <div
          className="tiles"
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
        <p className="ngf-state" role="status">
          {loadingMore ? 'Loading more fonts…' : 'No fonts match this search.'}
        </p>
      )}
    </FontsBoardSection>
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
  const { ref, visible } = useNearViewport();
  const family = useFontPreview(
    visible ? face?.previews.source : undefined,
    fontWeightRange(face),
    fontFaceStyle(face),
  );
  return (
    <FontsBoardTile
      ref={ref}
      name={group.family}
      sample={family === null ? 'No preview' : sample}
      sampleStyle={fontStyle(family, choice)}
      detail={group.categories[0] ? capitalize(group.categories[0]) : group.pack.title}
      restriction={family === null ? 'Font preview unavailable' : undefined}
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
