import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane } from '../Glass';
import { GlassToast } from '../GlassChrome';
import { GlassCheckbox, GlassSegmented } from '../GlassForms';
import { activateGlassOnEnter } from '../activation';
import {
  BrowserAssetCard,
  BrowserCategoryCard,
  BrowserDislikeSheet,
  BrowserImage,
  itemImage,
} from './AssetBrowserCards';
import { AssetBrowserTracks } from './AssetBrowserTracks';
import { AssetBrowserReviewDialog } from './AssetBrowserReviewDialog';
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

function FacetRow({ facet }: { facet: AssetBrowserFacet }) {
  return (
    <div className="asset-browser-facets" role="group" aria-label={facet.label}>
      {facet.icon && <CatalogueIcon name={facet.icon === 'view' ? 'layers' : 'camera'} size={20} />}
      {facet.options.map((option) => (
        <GlassButton key={option.id} size="sm" aria-pressed={option.selected} onClick={option.onClick}>
          {option.label}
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
  tracks,
  albums,
  audioLayout,
  siblings,
  trackReview,
  itemReview,
  reviewQueue,
  reviewTotals,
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
  const middleCrumb = breadcrumbs.length > 3 ? breadcrumbs.length - 3 : 0;
  const activePacks = packs?.options.filter((option) => option.selected).length ?? 0;
  const attachPrimary = surface === 'drawer' || !onAllow;
  useLayoutEffect(() => {
    const nav = crumbRef.current;
    if (nav) {
      nav.scrollLeft = nav.scrollWidth;
      if (focusBreadcrumb.current) nav.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    }
    focusBreadcrumb.current = false;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [pathKey]);

  const toggle = (item: AssetBrowserItem) => {
    if (item.state === 'disliked') setDisliked(item);
    else onToggle(item);
  };

  return (
    <div
      className="glass-asset-browser"
      data-surface={surface}
      data-audio-layout={audioLayout || undefined}
      onKeyDown={activateGlassOnEnter}
    >
      {game && (
        <div className="asset-browser-context">
          <span className="asset-browser-game">
            {game.image && <img src={game.image} alt="" />}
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
            {siblings && <FacetRow facet={siblings} />}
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
            <nav className="asset-browser-crumbs" aria-label="Breadcrumbs" ref={crumbRef}>
              {breadcrumbs.map((crumb, index) => (
                <span
                  className="asset-browser-crumb-step"
                  data-collapsed={(index > 0 && index < middleCrumb) || undefined}
                  key={`${index}:${crumb.id}`}
                >
                  {index !== 0 && <CatalogueIcon name="chevronRight" size={14} />}
                  <GlassButton
                    className="asset-browser-crumb"
                    aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}
                    aria-label={crumb.label}
                    tone="ghost"
                    size="sm"
                    embedded
                    onClick={crumb.onClick}
                  >
                    {index === 0 && <CatalogueIcon name="grid" size={16} />}
                    {index > 0 && index === middleCrumb && (
                      <span className="asset-browser-crumb-short" aria-hidden="true">
                        …
                      </span>
                    )}
                    <span
                      className={
                        index === 0 && middleCrumb > 0
                          ? 'asset-browser-deep-home'
                          : index > 0 && index === middleCrumb
                            ? 'asset-browser-crumb-full'
                            : undefined
                      }
                    >
                      {crumb.label === 'SSI (SmallScaleInt)' ? 'SSI' : crumb.label}
                    </span>
                  </GlassButton>
                </span>
              ))}
            </nav>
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
          <div className="asset-browser-body" ref={bodyRef} data-selection={!!(selected.length || reviewQueue?.count)}>
            {status}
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
            {groups?.map((group) => (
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
                      onToggle={() => toggle(item)}
                      onOpen={onOpenAsset ? () => onOpenAsset(item) : undefined}
                      review={itemReview?.(item)}
                      onReview={openReview}
                    />
                  ))}
                </div>
              </section>
            ))}
            {Boolean(tracks?.length) && tracks && (
              <AssetBrowserTracks
                key={pathKey}
                tracks={tracks}
                albums={albums}
                selected={selectedIds}
                onToggle={toggle}
                onOpenAsset={onOpenAsset}
                trackReview={trackReview}
                onReview={trackReview ? openReview : undefined}
                loadWaveform={loadWaveform}
              />
            )}
            {footer}
          </div>
        </div>
      </div>
      {(selected.length > 0 || !!reviewQueue?.count) && (
        <div className="asset-browser-selection-frame">
          {!!selected.length && !!reviewTotals && !!(reviewTotals.up + reviewTotals.down) && (
            <GlassPane
              className="asset-browser-so-far"
              aria-label={`So far: ${reviewTotals.up} thumbs up, ${reviewTotals.down} thumbs down`}
              role="status"
            >
              <span aria-hidden="true">
                <CatalogueIcon name="like" size={16} />
                {reviewTotals.up}
              </span>
              <span aria-hidden="true">
                <CatalogueIcon name="dislike" size={16} />
                {reviewTotals.down}
              </span>
            </GlassPane>
          )}
          <GlassPane
            className="asset-browser-selection"
            role="group"
            aria-label={selected.length ? 'Asset selection' : audioLayout ? 'Sound reviews' : 'Asset reviews'}
          >
            {selected.length > 0 ? (
              <>
                <span className="asset-browser-selection-stack" aria-hidden="true">
                  {selected
                    .slice(-4)
                    .reverse()
                    .map((item) => (
                      <span key={item.id}>
                        <BrowserImage image={itemImage(item)} icon={item.kind} />
                      </span>
                    ))}
                </span>
                <span className="asset-browser-selection-count" aria-live="polite">
                  <b>{selected.length}</b>
                  <span> selected</span>
                </span>
                <GlassOrb className="asset-browser-clear" aria-label="Clear the selection" onClick={onClear}>
                  <CatalogueIcon name="close" size={20} />
                </GlassOrb>
                {onDislike && (
                  <GlassOrb
                    className="asset-browser-action-dislike"
                    aria-label="Dislike the selection"
                    onClick={() => onDislike(selected)}
                  >
                    <CatalogueIcon name="dislike" size={20} />
                  </GlassOrb>
                )}
                {onAllow && (
                  <GlassOrb
                    tone={attachPrimary ? 'glass' : 'go'}
                    className="asset-browser-action-allow"
                    aria-label="Allow the selection"
                    disabled={selected.some((item) => item.canAllow === false)}
                    onClick={() => onAllow(selected)}
                  >
                    <CatalogueIcon name="like" size={20} />
                  </GlassOrb>
                )}
                {(onSelectionNote || onAttach) && (
                  <GlassOrb
                    tone={attachPrimary ? 'info' : 'glass'}
                    className="asset-browser-action-attach"
                    aria-label={onSelectionNote ? 'Add a note to the selection' : 'Attach to chat'}
                    onClick={(event) => {
                      if (onSelectionNote) openReview(onSelectionNote(selected), event.currentTarget);
                      else onAttach?.(selected);
                    }}
                  >
                    <CatalogueIcon name="message" size={20} />
                  </GlassOrb>
                )}
              </>
            ) : (
              reviewQueue && (
                <span
                  className="asset-browser-review-totals"
                  role="status"
                  aria-label={`${reviewQueue.up} thumbs up, ${reviewQueue.down} thumbs down, ${reviewQueue.notes} ${reviewQueue.notes === 1 ? 'note' : 'notes'}`}
                >
                  <span aria-hidden="true">
                    <CatalogueIcon name="like" size={16} />
                    {reviewQueue.up}
                  </span>
                  <span aria-hidden="true">
                    <CatalogueIcon name="dislike" size={16} />
                    {reviewQueue.down}
                  </span>
                  <span aria-hidden="true">
                    <CatalogueIcon name="message" size={16} />
                    {reviewQueue.notes}
                  </span>
                </span>
              )
            )}
            {!selected.length && !!reviewQueue?.count && (
              <GlassOrb
                tone="info"
                className="asset-browser-send-reviews"
                aria-label={`Send ${reviewQueue.count} ${reviewQueue.count === 1 ? 'review' : 'reviews'} to ${reviewQueue.destination ?? 'Talk'}`}
                disabled={reviewQueue.disabled}
                onClick={reviewQueue.onSend}
              >
                <CatalogueIcon name="arrowRight" size={20} />
              </GlassOrb>
            )}
          </GlassPane>
        </div>
      )}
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
