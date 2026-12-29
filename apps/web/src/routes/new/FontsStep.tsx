import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ScopeChoices } from '@ogm/contracts';

import {
  FontsBoardList,
  FontsBoardPreview,
  FontsBoardRow,
  FontsBoardScreen,
  FontsBoardSearch,
  FontsBoardSection,
  FontsBoardStyles,
  FontsBoardTabs,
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
const sample = 'Quest updated';
const label = 'Game text';
const categories = ['serif', 'sans', 'display', 'pixel', 'handwritten', 'blackletter', 'monospace'].map((value) => ({
  value,
  label: capitalize(value),
}));

export function FontsStep({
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
  background?: string | null;
  allowAiGenerated?: boolean;
  value: FontChoices;
  onChange(value: FontChoices): void;
  onFontProvenance?(asset: FontAsset): void;
}) {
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
  const textFace = assets?.find(({ id }) => id === value.gameText?.assetId);
  const textFamily = useFontPreview(textFace?.previews.source, fontWeightRange(textFace), fontFaceStyle(textFace));
  const complete = !fonts.isFetching;
  // Start from the board's game text default, once: Skip clears the choice so the planner can choose one.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    const gameText = value.gameText ?? defaultFontSelection(groups, complete);
    started.current = !!gameText;
    if (gameText !== value.gameText) onChange({ gameText });
  }, [groups, complete, value, onChange]);
  return (
    <FontsBoardScreen
      title="Fonts"
      step={step}
      total={total}
      onBack={onBack}
      onSkip={onSkip}
      onNext={onNext}
      preview={
        <FontsBoardPreview sample={sample} image={background} sampleStyle={fontStyle(textFamily, value.gameText)} />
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
          <FontSection
            groups={groups}
            loadingMore={fonts.isFetching}
            value={value.gameText}
            onChange={(choice) => {
              const face = assets?.find(({ id }) => id === choice.assetId);
              if (face) onFontProvenance?.(face);
              onChange({ gameText: choice });
            }}
          />
        </>
      )}
    </FontsBoardScreen>
  );
}

function FontSection({
  groups,
  loadingMore,
  value,
  onChange,
}: {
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
  return (
    <FontsBoardSection
      styles={
        <FontsBoardStyles
          label={label}
          bold={{
            pressed: value?.bold ?? false,
            onClick: boldChoice && (() => onChange(boldChoice)),
          }}
          italic={{
            pressed: value?.italic ?? false,
            onClick: italicChoice && (() => onChange(italicChoice)),
          }}
        />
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
        <FontsBoardList
          label={`${label} choices`}
          aria-busy={loadingMore}
          aria-description={`Showing ${visible.length + pinned.length} of ${filtered.length} loaded fonts${
            loadingMore ? '; more fonts are loading' : ''
          }${count < filtered.length ? '; scroll to show more' : ''}.`}
          tabIndex={0}
          more={
            count < filtered.length && (
              <span ref={sentinel} aria-hidden="true" data-font-more="" style={{ display: 'block', height: 1 }} />
            )
          }
        >
          {[...visible, ...pinned].map((item) => (
            <FontRow
              key={item.key}
              group={item}
              sample={sample}
              selection={group?.key === item.key ? value : undefined}
              onSelect={onChange}
              onFocus={() => setFocused(item.key)}
            />
          ))}
        </FontsBoardList>
      ) : (
        <p className="ngf-state" role="status">
          {loadingMore ? 'Loading more fonts…' : 'No fonts match this search.'}
        </p>
      )}
    </FontsBoardSection>
  );
}

function FontRow({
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
  const { ref, visible } = useNearViewport<HTMLButtonElement>();
  const family = useFontPreview(
    visible ? face?.previews.source : undefined,
    fontWeightRange(face),
    fontFaceStyle(face),
    ref,
  );
  return (
    <FontsBoardRow
      ref={ref}
      name={group.family}
      sample={family === null ? 'No preview' : sample}
      sampleStyle={fontStyle(family, choice)}
      loading={family === undefined}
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
