import { CatalogueIcon } from '../CatalogueIcon';
import { GlassOrb, GlassPane } from '../Glass';
import { BrowserImage, itemImage } from './AssetBrowserCards';
import type { AssetBrowserOpenReview, GlassAssetBrowserProps } from './types';

type Props = Pick<
  GlassAssetBrowserProps,
  | 'selected'
  | 'reviewQueue'
  | 'reviewTotals'
  | 'draftReviews'
  | 'onClear'
  | 'onDislike'
  | 'onAllow'
  | 'onSelectionNote'
  | 'onAttach'
  | 'audioLayout'
> & { attachPrimary: boolean; openReview: AssetBrowserOpenReview };

export function AssetBrowserSelection({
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
}: Props) {
  const totals = reviewQueue ?? (draftReviews ? reviewTotals : undefined);
  const visible = selected.length || reviewQueue?.count || (draftReviews && totals && totals.up + totals.down);
  if (!visible) return null;
  const queueNote = reviewQueue ? `, ${reviewQueue.notes} ${reviewQueue.notes === 1 ? 'note' : 'notes'}` : '';
  return (
    <div className="asset-browser-selection-frame" data-bulk={selected.length > 0}>
      {!!selected.length && !!reviewTotals && !!(reviewTotals.up + reviewTotals.down) && !draftReviews && (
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
            {onDislike && (!onSelectionNote || draftReviews) && (
              <GlassOrb
                className="asset-browser-action-dislike"
                aria-label="Dislike the selection"
                onClick={() => onDislike(selected)}
              >
                <CatalogueIcon name="dislike" size={20} />
              </GlassOrb>
            )}
            {onAllow && (!onSelectionNote || draftReviews) && (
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
          totals && (
            <span
              className="asset-browser-review-totals"
              role="status"
              aria-label={`${totals.up} thumbs up, ${totals.down} thumbs down${queueNote}`}
            >
              <span aria-hidden="true">
                <CatalogueIcon name="like" size={16} />
                {totals.up}
              </span>
              <span aria-hidden="true">
                <CatalogueIcon name="dislike" size={16} />
                {totals.down}
              </span>
              {reviewQueue && (
                <span aria-hidden="true">
                  <CatalogueIcon name="message" size={16} />
                  {reviewQueue.notes}
                </span>
              )}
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
  );
}
