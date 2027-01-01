import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import { CatalogueSearch } from '../CatalogueSearch';
import { GlassToast } from '../GlassChrome';
import { GlassSegmented } from '../GlassForms';
import { activateGlassOnEnter } from '../activation';
import { BrowserAssetCard, BrowserCategoryCard } from './AssetBrowserCards';
import { AssetBrowserCardGroup } from './AssetBrowserCardGroup';
import { AssetBrowserTools } from './AssetBrowserTools';
import { AssetBrowserTracks } from './AssetBrowserTracks';
import { AssetBrowserSelection } from './AssetBrowserSelection';
import { AssetBrowserViewHead } from './AssetBrowserSelectAll';
import { AssetBrowserReviewDialog } from './AssetBrowserReviewDialog';
import { AssetBrowserFacetRow } from './AssetBrowserFacetRow';
import { AssetBrowserFilterResults, AssetBrowserFilterSheet, AssetBrowserPackRail } from './AssetBrowserPackFilter';
import { AssetBrowserBreadcrumbs } from './AssetBrowserBreadcrumbs';
import { hasOwnPage, type AssetBrowserItem, type AssetBrowserReview, type GlassAssetBrowserProps } from './types';
import { scopeOptions, sortOptions } from './browser-options';
import { usePathEnd } from './use-path-end';
import './asset-browser.css';
import './asset-browser-searching.css';

export function GlassAssetBrowser({
  surface = 'catalogue',
  searching,
  startInBulk = false,
  game,
  scope = 'allowed',
  onScopeChange,
  search,
  breadcrumbs,
  categories,
  groups,
  featured,
  tracks,
  albums,
  audioLayout,
  siblings,
  itemReview,
  view,
  reviewQueue,
  reviewTotals,
  ratings,
  onSelectionNote,
  packs,
  facet,
  sort,
  selected,
  covered,
  onToggle,
  onClear,
  selectionVote,
  done,
  onOpenAsset,
  loadWaveform,
  status,
  notice,
  footer,
}: GlassAssetBrowserProps) {
  const [showFilter, setShowFilter] = useState(false);
  // Search starts as a magnifying glass beside Select several, and opens to the field above the row (#5174).
  const [finding, setFinding] = useState(() => !!search?.value);
  const findRef = useRef<HTMLDivElement>(null);
  const shownFinding = useRef(finding);
  // Opening it puts the cursor in it; a search still open from before does not take the focus on arrival.
  useLayoutEffect(() => {
    if (finding && !shownFinding.current) findRef.current?.querySelector('input')?.focus();
    shownFinding.current = finding;
  }, [finding]);
  const closeFilter = useCallback(() => setShowFilter(false), []);
  const filterRef = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<{ details: AssetBrowserReview; anchor: HTMLElement }>();
  const openReview = (details: AssetBrowserReview, anchor: HTMLElement) => setReview({ details, anchor });
  const selectedIds = useMemo(
    () => new Set([...selected.map((item) => item.id), ...(covered ?? [])]),
    [selected, covered],
  );
  const crumbRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const focusBreadcrumb = useRef(false);
  const pathKey = breadcrumbs.map(({ id }) => id).join('/');
  const [bulkOn, setBulkOn] = useState(startInBulk);
  // Something that is selected, such as by an earlier visit, must show where it is.
  const bulk = bulkOn || selected.length > 0;
  usePathEnd(crumbRef, breadcrumbs, packs || siblings, sort);
  useLayoutEffect(() => {
    if (focusBreadcrumb.current) crumbRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    focusBreadcrumb.current = false;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [pathKey]);

  const hasReviews = !!reviewTotals && reviewTotals.up + reviewTotals.down + reviewTotals.notes > 0;
  const assetCard = (item: AssetBrowserItem) => (
    <BrowserAssetCard
      key={item.id}
      item={item}
      bulk={bulk}
      selected={selectedIds.has(item.id)}
      onToggle={() => onToggle(item)}
      onOpen={onOpenAsset && hasOwnPage(item, surface, !!game) ? () => onOpenAsset(item) : undefined}
      review={itemReview(item)}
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
          {game && (
            <span className="asset-browser-game" data-coming-soon-logo={game.comingSoonLogo || undefined}>
              {game.image && <img {...apiMediaProps(game.image)} alt="" />}
              <span>{game.name}</span>
            </span>
          )}
          {game && (
            <GlassSegmented
              label="Which assets"
              value={scope}
              options={scopeOptions}
              disabled={!onScopeChange}
              onValueChange={(value) => onScopeChange?.(value === 'all' ? 'all' : 'allowed')}
            />
          )}
        </div>
      )}
      <div className="asset-browser-results">
        {(sort?.onChange || siblings || packs || facet) && (
          <aside className="asset-browser-audio-rail" aria-label={audioLayout ? 'Sound filters' : 'Asset filters'}>
            {sort?.onChange && (
              <GlassSegmented
                label="Sort sound"
                variant="catalogue"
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
          {search && finding && (
            <div
              ref={findRef}
              className="asset-browser-find"
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                search.onChange('');
                setFinding(false);
              }}
            >
              <CatalogueSearch {...search} onClose={() => setFinding(false)} />
            </div>
          )}
          <div className="asset-browser-nav">
            <AssetBrowserBreadcrumbs {...{ breadcrumbs, pathKey, surface, audioLayout }} navRef={crumbRef} />
            <AssetBrowserTools
              {...{ packs, siblings, facet, sort, filterRef, showFilter }}
              onFilter={() => setShowFilter(true)}
              finding={search ? finding : undefined}
              onFind={() => setFinding(!finding)}
              bulk={bulk}
              onBulk={() => {
                setBulkOn(!bulk);
                if (bulk) onClear();
              }}
            />
          </div>
          {facet && !facet.outer && <AssetBrowserFacetRow facet={facet} />}
          <div
            className="asset-browser-body"
            ref={bodyRef}
            aria-busy={searching || undefined}
            data-selection={!!(selected.length || reviewQueue || hasReviews)}
          >
            {view && bulk ? (
              <AssetBrowserViewHead view={view} />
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
                    bulk={bulk}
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
                bulk={bulk}
                selected={selectedIds}
                onToggle={onToggle}
                onOpenAsset={onOpenAsset}
                itemReview={itemReview}
                onReview={openReview}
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
          onClear,
          selectionVote,
          onSelectionNote,
          done,
          audioLayout,
          openReview,
        }}
      />
      {notice && <GlassToast className="asset-browser-toast">{notice}</GlassToast>}
      {showFilter && (packs || siblings || facet) && (
        <AssetBrowserFilterSheet {...{ packs, siblings, facet }} trigger={filterRef} onClose={closeFilter} />
      )}
      {review && (
        <AssetBrowserReviewDialog review={review.details} anchor={review.anchor} onClose={() => setReview(undefined)} />
      )}
    </div>
  );
}
