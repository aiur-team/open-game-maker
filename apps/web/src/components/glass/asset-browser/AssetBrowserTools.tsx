import type { Ref } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import type { GlassAssetBrowserProps } from './types';

const sortLabels = { pack: 'Sort: pack order', az: 'Sort: A to Z', za: 'Sort: Z to A' };

/** Beside the breadcrumbs: the filter, the sort order, search and bulk selection. A wide rail has the first two itself. */
export function AssetBrowserTools({
  packs,
  siblings,
  facet: view,
  sort,
  filterRef,
  showFilter,
  onFilter,
  bulk,
  onBulk,
  finding,
  onFind,
}: Pick<GlassAssetBrowserProps, 'packs' | 'siblings' | 'facet' | 'sort'> & {
  filterRef: Ref<HTMLButtonElement>;
  showFilter: boolean;
  onFilter(): void;
  /** Whether several assets are being selected. */
  bulk: boolean;
  onBulk(): void;
  /** Whether the search field is open, where the browser can search. */
  finding?: boolean;
  onFind(): void;
}) {
  const facet = view?.outer ? view : undefined;
  const activePacks = packs?.options.filter((option) => option.selected).length ?? 0;
  const active = activePacks + (facet?.options.filter((option) => option.selected).length ?? 0);
  return (
    <div className="asset-browser-tools">
      {(packs || siblings || facet) && (
        <GlassOrb
          ref={filterRef}
          size="sm"
          aria-haspopup="dialog"
          aria-label={active ? `Filter, ${active} selected` : 'Filter'}
          aria-expanded={showFilter}
          aria-pressed={showFilter}
          disabled={!siblings && !facet && !packs?.options.length}
          onClick={onFilter}
        >
          <CatalogueIcon name="filter" />
          {active > 0 && <span className="asset-browser-filter-indicator" />}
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
      {finding !== undefined && (
        <GlassOrb size="sm" aria-label="Search" aria-expanded={finding} aria-pressed={finding} onClick={onFind}>
          <CatalogueIcon name="search" />
        </GlassOrb>
      )}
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
