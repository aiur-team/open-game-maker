import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import { GlassToast } from '../GlassChrome';
import { GlassSegmented } from '../GlassForms';
import { activateGlassOnEnter } from '../activation';
import { BrowserAssetCard, BrowserCategoryCard, BrowserDislikeSheet } from './AssetBrowserCards';
import { AssetBrowserCardGroup } from './AssetBrowserCardGroup';
import { AssetBrowserTracks } from './AssetBrowserTracks';
import { AssetBrowserSelection } from './AssetBrowserSelection';
import { AssetBrowserViewHead } from './AssetBrowserSelectAll';
import { AssetBrowserReviewDialog } from './AssetBrowserReviewDialog';
import { AssetBrowserFacetRow } from './AssetBrowserFacetRow';
import { AssetBrowserFilterResults, AssetBrowserFilterSheet, AssetBrowserPackRail } from './AssetBrowserPackFilter';
import { AssetBrowserBreadcrumbs } from './AssetBrowserBreadcrumbs';
import type { AssetBrowserItem, AssetBrowserReview, GlassAssetBrowserProps } from './types';
import './asset-browser.css';
const scopeOptions = [
  { value: 'allowed', label: 'Allowed' },
  { value: 'all', label: 'All assets' },
];
const sortLabels = { pack: 'Sort: pack order', az: 'Sort: A to Z', za: 'Sort: Z to A' };
const sortOptions = [
  { value: 'pack', label: 'Pack' },
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
];

export function GlassAssetBrowser({
  surface = 'catalogue',
  game,
  scope = 'allowed',
  onScopeChange,
  breadcrumbs,
  categories,
  groups,
  featured,
  tracks,
  albums,
  audioLayout,
  siblings,
  trackReview,
  itemReview,
  view,
  reviewQueue,
  reviewTotals,
  ratings,
  draftReviews,
  onSelectionNote,
  onReviewOpen,
  packs,
  facet,
  sort,
  selected,
  onToggle,
  onClear,
  selectionVote,
  onRestore,
  onAttach,
  onOpenAsset,
  loadWaveform,
  status,
  notice,
  footer,
}: GlassAssetBrowserProps) {
  const [showFilter, setShowFilter] = useState(false);
  const closeFilter = useCallback(() => setShowFilter(false), []);
  const filterRef = useRef<HTMLButtonElement>(null);
  const [disliked, setDisliked] = useState<AssetBrowserItem>();
  const [review, setReview] = useState<{ details: AssetBrowserReview; anchor: HTMLElement }>();
  const openReview = (details: AssetBrowserReview, anchor: HTMLElement) => {
    onReviewOpen?.();
    setReview({ details, anchor });
  };
  const selectedIds = useMemo(() => new Set(selected.map((item) => item.id)), [selected]);
  const crumbRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusBreadcrumb = useRef(false);
  const pathKey = breadcrumbs.map(({ id }) => id).join('/');
  const activePacks = packs?.options.filter((option) => option.selected).length ?? 0;
  useLayoutEffect(() => {
    const nav = crumbRef.current;
    if (nav) {
      nav.scrollLeft = nav.scrollWidth;
      if (focusBreadcrumb.current) nav.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    }
    focusBreadcrumb.current = false;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [pathKey]);

  const hasReviews =
    draftReviews && !!reviewTotals && reviewTotals.up + reviewTotals.down + (reviewTotals.notes ?? 0) > 0;
  const assetCard = (item: AssetBrowserItem) => (
    <BrowserAssetCard
      key={item.id}
      item={item}
      selected={selectedIds.has(item.id)}
      onToggle={() => onToggle(item)}
      onOpen={onOpenAsset ? () => onOpenAsset(item) : undefined}
      onDisliked={() => setDisliked(item)}
      review={itemReview?.(item)}
      onReview={openReview}
    />
  );

  return (
    <div
      className="glass-asset-browser"
      data-surface={surface}
      data-audio-layout={audioLayout || undefined}
      onKeyDown={activateGlassOnEnter}
    >
      {game && (
        <div className="asset-browser-context">
          <span className="asset-browser-game" data-coming-soon-logo={game.comingSoonLogo || undefined}>
            {game.image && <img {...apiMediaProps(game.image)} alt="" />}
            <span>{game.name}</span>
          </span>
          <GlassSegmented
            label="Which assets"
            value={scope}
            options={scopeOptions}
            disabled={!onScopeChange}
            onValueChange={(value) => onScopeChange?.(value === 'all' ? 'all' : 'allowed')}
          />
        </div>
      )}
      <div className="asset-browser-results">
        {(sort?.onChange || siblings || packs || facet) && (
          <aside className="asset-browser-audio-rail" aria-label={audioLayout ? 'Sound filters' : 'Asset filters'}>
            {sort?.onChange && (
              <GlassSegmented
                label="Sort sound"
                value={sort.value}
                options={sortOptions}
                onValueChange={(value) => {
                  if (value === 'pack' || value === 'az' || value === 'za') sort.onChange?.(value);
                }}
              />
            )}
            {siblings && <AssetBrowserFacetRow facet={siblings} categoryLabels />}
            {facet && <AssetBrowserFacetRow facet={facet} />}
            {packs && <AssetBrowserPackRail filter={packs} />}
          </aside>
        )}
        <div className="asset-browser-column">
          <div className="asset-browser-nav">
            <AssetBrowserBreadcrumbs breadcrumbs={breadcrumbs} navRef={crumbRef} pathKey={pathKey} />
            {(packs || siblings || sort) && (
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
                    onClick={() => setShowFilter(true)}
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
              </div>
            )}
          </div>
          {facet && <AssetBrowserFacetRow facet={facet} />}
          <div
            className="asset-browser-body"
            ref={bodyRef}
            data-selection={!!(selected.length || reviewQueue?.count || hasReviews)}
          >
            {view ? (
              <AssetBrowserViewHead view={view} onReview={openReview} />
            ) : (
              packs && <AssetBrowserFilterResults filter={packs} />
            )}
            {status}
            {featured && <AssetBrowserCardGroup oneRow group={featured} renderCard={assetCard} />}
            {Boolean(categories?.length) && (
              <div className="asset-browser-grid">
                {categories?.map((category) => (
                  <BrowserCategoryCard
                    key={category.id}
                    category={category}
                    loadWaveform={loadWaveform}
                    onReview={openReview}
                    onOpen={(event) => {
                      focusBreadcrumb.current = event.detail === 0;
                      category.onClick();
                    }}
                  />
                ))}
              </div>
            )}
            {groups?.map((group) => (
              <AssetBrowserCardGroup key={group.id} group={group} renderCard={assetCard} />
            ))}
            {Boolean(tracks?.length) && tracks && (
              <AssetBrowserTracks
                key={pathKey}
                tracks={tracks}
                albums={albums}
                selected={selectedIds}
                onToggle={onToggle}
                onOpenAsset={onOpenAsset}
                onDisliked={setDisliked}
                trackReview={trackReview}
                onReview={trackReview ? openReview : undefined}
                loadWaveform={loadWaveform}
              />
            )}
            {footer}
          </div>
        </div>
      </div>
      <AssetBrowserSelection
        {...{
          selected,
          reviewQueue,
          reviewTotals,
          ratings,
          draftReviews,
          onClear,
          selectionVote,
          onSelectionNote,
          onAttach,
          audioLayout,
          openReview,
        }}
      />
      {notice && <GlassToast className="asset-browser-toast">{notice}</GlassToast>}
      {disliked && (
        <BrowserDislikeSheet
          item={disliked}
          onClose={() => setDisliked(undefined)}
          onAllow={
            onRestore
              ? () => {
                  onRestore([disliked]);
                  setDisliked(undefined);
                }
              : undefined
          }
        />
      )}
      {showFilter && (packs || siblings) && (
        <AssetBrowserFilterSheet packs={packs} siblings={siblings} trigger={filterRef} onClose={closeFilter} />
      )}
      {review && (
        <AssetBrowserReviewDialog review={review.details} anchor={review.anchor} onClose={() => setReview(undefined)} />
      )}
    </div>
  );
}
