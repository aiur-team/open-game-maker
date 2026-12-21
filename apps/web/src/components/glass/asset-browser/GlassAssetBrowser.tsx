import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import { GlassToast } from '../GlassChrome';
import { GlassCheckbox, GlassSegmented } from '../GlassForms';
import { activateGlassOnEnter } from '../activation';
import { BrowserAssetCard, BrowserCategoryCard, BrowserDislikeSheet } from './AssetBrowserCards';
import { AssetBrowserTracks } from './AssetBrowserTracks';
import { AssetBrowserSelection } from './AssetBrowserSelection';
import { AssetBrowserReviewDialog } from './AssetBrowserReviewDialog';
import { AssetBrowserBreadcrumbs } from './AssetBrowserBreadcrumbs';
import { categoryTitle } from './category-title';
import type { AssetBrowserFacet, AssetBrowserItem, AssetBrowserReview, GlassAssetBrowserProps } from './types';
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

function FacetRow({ facet, categoryLabels }: { facet: AssetBrowserFacet; categoryLabels?: boolean }) {
  return (
    <div
      className="asset-browser-facets"
      role="group"
      aria-label={categoryLabels ? categoryTitle(facet.label) : facet.label}
    >
      {facet.icon && <CatalogueIcon name={facet.icon === 'view' ? 'layers' : 'camera'} size={20} />}
      {facet.options.map((option) => (
        <GlassButton key={option.id} size="sm" aria-pressed={option.selected} onClick={option.onClick}>
          {categoryLabels ? categoryTitle(option.label) : option.label}
        </GlassButton>
      ))}
    </div>
  );
}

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
  reviewQueue,
  reviewTotals,
  draftReviews,
  onSelectionNote,
  onReviewOpen,
  packs,
  facet,
  sort,
  selected,
  onToggle,
  onClear,
  onAllow,
  onRestore = onAllow,
  onDislike,
  onAttach,
  onOpenAsset,
  loadWaveform,
  status,
  notice,
  footer,
}: GlassAssetBrowserProps) {
  const [showPacks, setShowPacks] = useState(false);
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
  const attachPrimary = surface === 'drawer' || !onAllow || !!onSelectionNote;
  useLayoutEffect(() => {
    const nav = crumbRef.current;
    if (nav) {
      nav.scrollLeft = nav.scrollWidth;
      if (focusBreadcrumb.current) nav.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    }
    focusBreadcrumb.current = false;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [pathKey]);

  const hasReviews = draftReviews && !!reviewTotals && !!(reviewTotals.up + reviewTotals.down);
  const groupCards = (group: NonNullable<GlassAssetBrowserProps['featured']>) => (
    <section key={group.id} className="asset-browser-group" aria-label={group.label}>
      {group.label && (
        <h3 className="asset-browser-pack">
          {group.label} <span>{group.items.length}</span>
        </h3>
      )}
      <div className="asset-browser-grid">
        {group.items.map((item) => (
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
        ))}
      </div>
    </section>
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
            {siblings && <FacetRow facet={siblings} categoryLabels />}
            {facet && <FacetRow facet={facet} />}
            {packs && (
              <div className="asset-browser-audio-packs" role="group" aria-label={packs.label}>
                {packs.options.map((option) => (
                  <GlassCheckbox
                    key={option.id}
                    label={
                      <span className="asset-browser-audio-pack-label">
                        <span>{option.label}</span>
                        {option.count !== undefined && (
                          <span className="asset-browser-album-count" aria-hidden="true">
                            {option.count}
                          </span>
                        )}
                      </span>
                    }
                    checked={option.selected}
                    onChange={option.onClick}
                  />
                ))}
              </div>
            )}
          </aside>
        )}
        <div className="asset-browser-column">
          <div className="asset-browser-nav">
            <AssetBrowserBreadcrumbs breadcrumbs={breadcrumbs} navRef={crumbRef} pathKey={pathKey} />
            {(packs || sort) && (
              <div className="asset-browser-tools">
                {packs && (
                  <GlassOrb
                    size="sm"
                    aria-label={activePacks ? `Filter by pack, ${activePacks} selected` : 'Filter by pack'}
                    aria-expanded={showPacks}
                    aria-pressed={showPacks}
                    disabled={!packs.options.length}
                    onClick={() => setShowPacks((visible) => !visible)}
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
          {showPacks && Boolean(packs?.options.length) && packs && <FacetRow facet={packs} />}
          {facet && <FacetRow facet={facet} />}
          <div
            className="asset-browser-body"
            ref={bodyRef}
            data-selection={!!(selected.length || reviewQueue?.count || hasReviews)}
          >
            {status}
            {featured && groupCards(featured)}
            {Boolean(categories?.length) && (
              <div className="asset-browser-grid">
                {categories?.map((category) => (
                  <BrowserCategoryCard
                    key={category.id}
                    category={category}
                    onReview={openReview}
                    onOpen={(event) => {
                      focusBreadcrumb.current = event.detail === 0;
                      category.onClick();
                    }}
                  />
                ))}
              </div>
            )}
            {groups?.map(groupCards)}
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
          draftReviews,
          onClear,
          onDislike,
          onAllow,
          onSelectionNote,
          onAttach,
          audioLayout,
          attachPrimary,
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
      {review && (
        <AssetBrowserReviewDialog review={review.details} anchor={review.anchor} onClose={() => setReview(undefined)} />
      )}
    </div>
  );
}
