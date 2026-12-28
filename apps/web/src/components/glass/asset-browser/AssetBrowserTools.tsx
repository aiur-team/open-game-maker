import type { Ref } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import type { GlassAssetBrowserProps } from './types';

const sortLabels = { pack: 'Sort: pack order', az: 'Sort: A to Z', za: 'Sort: Z to A' };

/** Beside the breadcrumbs: the filter, the sort order and bulk selection. A wide rail has the first two itself. */
export function AssetBrowserTools({
  packs,
  siblings,
  sort,
  filterRef,
  showFilter,
  onFilter,
  bulk,
  onBulk,
}: Pick<GlassAssetBrowserProps, 'packs' | 'siblings' | 'sort'> & {
  filterRef: Ref<HTMLButtonElement>;
  showFilter: boolean;
  onFilter(): void;
  /** Whether several assets are being selected. */
  bulk: boolean;
  onBulk(): void;
}) {
  const activePacks = packs?.options.filter((option) => option.selected).length ?? 0;
  return (
    <div className="asset-browser-tools">
      {(packs || siblings) && (
        <GlassOrb
          ref={filterRef}
          size="sm"
          aria-haspopup="dialog"
          aria-label={activePacks ? `Filter, ${activePacks} selected` : 'Filter'}
          aria-expanded={showFilter}
          aria-pressed={showFilter}
          disabled={!siblings && !packs?.options.length}
          onClick={onFilter}
        >
          <CatalogueIcon name="filter" />
          {activePacks > 0 && <span className="asset-browser-filter-indicator" />}
        </GlassOrb>
      )}
      {sort &&
        (sort.value === 'pack' ? (
          <GlassOrb size="sm" aria-label={sortLabels.pack} onClick={sort.onCycle}>
            <CatalogueIcon name="pack-order" />
          </GlassOrb>
        ) : (
          <GlassButton
            size="sm"
            className="asset-browser-sort-order"
            aria-label={sortLabels[sort.value]}
            onClick={sort.onCycle}
          >
            {sort.value === 'az' ? 'A–Z' : 'Z–A'}
          </GlassButton>
        ))}
      <GlassOrb
        size="sm"
        className="asset-browser-bulk"
        aria-label="Select several"
        aria-pressed={bulk}
        onClick={onBulk}
      >
        <CatalogueIcon name="select-several" />
      </GlassOrb>
    </div>
  );
}
