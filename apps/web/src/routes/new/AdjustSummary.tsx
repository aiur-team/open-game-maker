import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { GlassAssetCount, GlassButton, GlassSummaryRow, GlassSummaryRows } from '../../components/glass';
import type { StyleChoice } from './catalog';
import { loadAdjustInventory } from './adjust-inventory';
import { fetchAdjustPage, fetchAdjustUsage } from './adjust-catalog';
import { ATLAS_PACK, atlasGroupChoice, isAtlasAsset } from './adjust-atlas';
import { resolveAdjustAssets } from './adjust-resolve';
import type { AdjustSelection } from './adjust-selection';
import './adjust-summary.css';

const groups = [
  ['Sprites', 'sprite', ['sprite', 'sheet', 'tile']],
  ['Maps', 'map', ['map']],
  ['Animations', 'animation', ['animation']],
  ['Models', 'model', ['model']],
  ['Music', 'music', ['music']],
  ['SFX', 'sfx', ['sfx']],
] as const;

export function AdjustSummary({
  styles,
  selection,
  assetPacks,
  allowAiGenerated,
  onEdit,
  onReady,
}: {
  styles: StyleChoice[];
  selection: AdjustSelection;
  assetPacks?: ReadonlyMap<string, string>;
  allowAiGenerated: boolean;
  onEdit(): void;
  onReady(ready: boolean): void;
}) {
  const inventory = useQuery({
    queryKey: ['adjust-inventory', selection, styles, allowAiGenerated],
    queryFn: ({ signal }) => loadAdjustInventory(selection, styles, allowAiGenerated, { signal, assetPacks }),
    retry: false,
  });
  const atlasChoice = atlasGroupChoice(selection, styles);
  const atlas = useQuery({
    queryKey: ['adjust-atlas-count', allowAiGenerated],
    queryFn: ({ signal }) => fetchAdjustPage({ kind: 'sprite', pack: ATLAS_PACK, allowAiGenerated }, undefined, signal),
    enabled: atlasChoice === 'want',
    retry: false,
  });
  const ready = inventory.isSuccess && (atlasChoice !== 'want' || atlas.isSuccess);
  useEffect(() => onReady(ready), [ready, onReady]);
  if (inventory.isPending || (atlasChoice === 'want' && atlas.isPending)) return <p>Loading assets…</p>;
  if (inventory.isError || (atlasChoice === 'want' && atlas.isError))
    return (
      <p role="alert">
        Assets are unavailable.{' '}
        <GlassButton
          onClick={() => {
            void inventory.refetch();
            if (atlasChoice === 'want') void atlas.refetch();
          }}
        >
          Retry
        </GlassButton>
      </p>
    );
  const wanted = new Set(resolveAdjustAssets(selection, inventory.data).want);
  const chosen = inventory.data.filter(
    (asset) => wanted.has(asset.id) && !(atlasChoice === 'want' && isAtlasAsset(asset.id)),
  );
  const atlasExcluded = inventory.data.filter(
    (asset) => isAtlasAsset(asset.id) && asset.kind && selection.asset[asset.id] === 'avoid',
  ).length;
  const atlasCount = atlasChoice === 'want' ? Math.max(0, (atlas.data?.facets?.kind?.sprite ?? 0) - atlasExcluded) : 0;
  const sets = new Map(styles.map((style) => [style.id, style]));
  const packs = new Map(styles.flatMap((style) => style.packs.map((pack) => [pack.id, pack] as const)));
  const pixelPacks = new Set(
    styles.filter(({ familyId }) => familyId === 'pixel-art').flatMap((style) => style.packs.map(({ id }) => id)),
  );
  const assets = new Map(inventory.data.map((asset) => [asset.id, asset]));
  const packSizes = new Map<string, number>();
  for (const asset of inventory.data) packSizes.set(asset.packId, (packSizes.get(asset.packId) ?? 0) + 1);
  const rows = (['set', 'pack', 'asset'] as const).flatMap((level) =>
    Object.entries(selection[level]).map(([id, choice]) => {
      const style = level === 'set' ? sets.get(id) : undefined;
      const pack = level === 'pack' ? packs.get(id) : undefined;
      const asset = level === 'asset' ? assets.get(id) : undefined;
      const packSize = pack?.id === ATLAS_PACK && atlasChoice === 'want' ? atlasCount : packSizes.get(id);
      return {
        key: `${level}:${id}`,
        title: style?.label ?? pack?.name ?? asset?.title ?? 'Unavailable asset',
        detail: style
          ? `${style.packs.length} ${style.packs.length === 1 ? 'pack' : 'packs'}`
          : packSize === undefined
            ? undefined
            : `${packSize} ${packSize === 1 ? 'asset' : 'assets'}`,
        image: style?.packs.find((item) => item.thumbnailUrl)?.thumbnailUrl ?? pack?.thumbnailUrl ?? asset?.thumbnail,
        pixel: style
          ? style.familyId === 'pixel-art'
          : pack
            ? pixelPacks.has(id)
            : ['sprite', 'sheet', 'tile'].includes(asset?.kind ?? ''),
        packIds: style ? style.packs.map((item) => item.id) : pack ? [pack.id] : [],
        usedInCount: asset?.usedInCount,
        choice,
      };
    }),
  );
  return (
    <section className="adjust-summary" aria-label="Selected assets">
      <div className="adjust-summary-counts" role="list" aria-label="Assets by type">
        {groups.map(([label, icon, kinds]) => {
          const count =
            chosen.filter((asset) => asset.kind && (kinds as readonly string[]).includes(asset.kind)).length +
            (label === 'Sprites' ? atlasCount : 0);
          return <GlassAssetCount key={label} label={label} icon={icon} count={count} />;
        })}
      </div>
      <div className="adjust-summary-picks">
        {rows.length === 0 && <p>No asset choices yet.</p>}
        {(['want', 'avoid'] as const).map((choice) => {
          const groupRows = rows.filter((row) => row.choice === choice);
          if (!groupRows.length) return null;
          return (
            <GlassSummaryRows key={choice} choice={choice} count={groupRows.length}>
              {groupRows.map((row) => (
                <SummaryRow key={row.key} row={row} allowAiGenerated={allowAiGenerated} onEdit={onEdit} />
              ))}
            </GlassSummaryRows>
          );
        })}
      </div>
    </section>
  );
}

function SummaryRow({
  row,
  allowAiGenerated,
  onEdit,
}: {
  row: {
    title: string;
    detail?: string;
    image?: string;
    pixel: boolean;
    packIds: string[];
    usedInCount?: number;
    choice: 'want' | 'avoid';
  };
  allowAiGenerated: boolean;
  onEdit(): void;
}) {
  const usage = useQuery({
    queryKey: ['adjust-usage', [...row.packIds].sort(), allowAiGenerated],
    queryFn: ({ signal }) => fetchAdjustUsage(row.packIds, allowAiGenerated, signal),
    enabled: row.packIds.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  return (
    <GlassSummaryRow
      title={row.title}
      detail={row.detail}
      image={row.image}
      pixel={row.pixel}
      usedInCount={row.usedInCount ?? usage.data}
      choice={row.choice}
      onEdit={onEdit}
    />
  );
}
