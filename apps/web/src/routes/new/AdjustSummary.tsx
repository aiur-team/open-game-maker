import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { CatalogueIcon, GlassButton, GlassPane, GlassSummaryRow } from '../../components/glass';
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
  ['Effects', 'effect', ['effect']],
  ['Audio', 'music', ['music', 'sfx', 'voice']],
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
  const assets = new Map(inventory.data.map((asset) => [asset.id, asset]));
  const rows = (['set', 'pack', 'asset'] as const).flatMap((level) =>
    Object.entries(selection[level]).map(([id, choice]) => {
      const style = level === 'set' ? sets.get(id) : undefined;
      const pack = level === 'pack' ? packs.get(id) : undefined;
      const asset = level === 'asset' ? assets.get(id) : undefined;
      return {
        key: `${level}:${id}`,
        title: style?.label ?? pack?.name ?? asset?.title ?? 'Unavailable asset',
        detail: style ? `${style.packs.length} ${style.packs.length === 1 ? 'pack' : 'packs'}` : undefined,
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
          return (
            <GlassPane key={label} role="listitem" aria-label={`${label}: ${count}`}>
              <CatalogueIcon name={icon} size={18} />
              <b>{count}</b>
            </GlassPane>
          );
        })}
      </div>
      <div className="adjust-summary-rows">
        {rows.length === 0 && <p>No asset choices yet.</p>}
        {rows.map((row) => (
          <SummaryRow key={row.key} row={row} allowAiGenerated={allowAiGenerated} onEdit={onEdit} />
        ))}
      </div>
    </section>
  );
}

function SummaryRow({
  row,
  allowAiGenerated,
  onEdit,
}: {
  row: { title: string; detail?: string; packIds: string[]; usedInCount?: number; choice: 'want' | 'avoid' };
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
      appearance="new-game"
      title={row.title}
      detail={row.detail}
      usedInCount={row.usedInCount ?? usage.data}
      choice={row.choice}
      onEdit={onEdit}
    />
  );
}
