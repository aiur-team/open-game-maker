import { useState } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane } from '../Glass';
import { BrowserImage, itemArtKey, itemImage } from './AssetBrowserCards';
import { AssetBrowserRatingsDialog } from './AssetBrowserRatings';
import { AssetBrowserVoteButtons } from './AssetBrowserVoteButtons';
import type { AssetBrowserOpenReview, AssetBrowserReviewTotals, GlassAssetBrowserProps } from './types';

type Props = Pick<
  GlassAssetBrowserProps,
  | 'selected'
  | 'reviewQueue'
  | 'reviewTotals'
  | 'ratings'
  | 'draftReviews'
  | 'onClear'
  | 'selectionVote'
  | 'onSelectionNote'
  | 'onAttach'
  | 'audioLayout'
> & { openReview: AssetBrowserOpenReview };

/** What has been rated so far. It opens the ratings themselves where they can still change. */
function ReviewTotals({
  totals,
  label,
  onOpen,
}: {
  totals: AssetBrowserReviewTotals;
  label: string;
  onOpen?(anchor: HTMLElement): void;
}) {
  const counts = (
    <>
      <span data-rating="up" aria-hidden="true">
        <CatalogueIcon name="like" size={16} />
        {totals.up}
      </span>
      <span data-rating="down" aria-hidden="true">
        <CatalogueIcon name="dislike" size={16} />
        {totals.down}
      </span>
      {totals.notes !== undefined && (
        <span data-rating="notes" aria-hidden="true">
          <CatalogueIcon name="message" size={16} />
          {totals.notes}
        </span>
      )}
    </>
  );
  return (
    <span className="asset-browser-review-totals" role="status" aria-label={label}>
      {onOpen ? (
        <GlassButton
          tone="ghost"
          embedded
          aria-label={`Edit ratings, ${label}`}
          aria-haspopup="dialog"
          onClick={(event) => onOpen(event.currentTarget)}
        >
          {counts}
        </GlassButton>
      ) : (
        counts
      )}
    </span>
  );
}

const totalsLabel = ({ up, down, notes }: AssetBrowserReviewTotals) =>
  `${up} thumbs up, ${down} thumbs down${notes === undefined ? '' : `, ${notes} ${notes === 1 ? 'note' : 'notes'}`}`;

export function AssetBrowserSelection({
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
}: Props) {
  const [ratingsAnchor, setRatingsAnchor] = useState<HTMLElement>();
  const totals = reviewQueue ?? (draftReviews || ratingsAnchor ? reviewTotals : undefined);
  const rated = reviewTotals && reviewTotals.up + reviewTotals.down + (reviewTotals.notes ?? 0) > 0;
  // The list keeps its place beside this button while its last rating is being changed.
  const openRatings = ratings?.entries.length || ratingsAnchor ? setRatingsAnchor : undefined;
  if (!selected.length && !reviewQueue?.count && !(draftReviews && rated) && !ratingsAnchor) return null;
  return (
    <div
      className="asset-browser-selection-frame"
      data-bulk={selected.length > 0}
      data-votes={selected.length > 0 && !!selectionVote}
    >
      {selected.length > 0 && reviewTotals && (rated || ratingsAnchor) && !draftReviews && (
        <GlassPane className="asset-browser-so-far">
          <ReviewTotals
            totals={{ up: reviewTotals.up, down: reviewTotals.down }}
            label={`So far: ${reviewTotals.up} thumbs up, ${reviewTotals.down} thumbs down`}
            onOpen={openRatings}
          />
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
                    <BrowserImage image={itemImage(item)} icon={item.kind} artKey={itemArtKey(item)} />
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
            {selectionVote && (
              <AssetBrowserVoteButtons
                vote={selectionVote.vote}
                target="the selection"
                canAllow={selectionVote.canAllow}
                onVote={selectionVote.onVote}
              />
            )}
            {(onSelectionNote || onAttach) && (
              <GlassOrb
                tone={selectionVote ? 'glass' : 'info'}
                aria-label={onSelectionNote ? 'Add a note to the selection' : 'Attach to chat'}
                onClick={(event) => {
                  if (onSelectionNote) openReview(onSelectionNote(selected), event.currentTarget);
                  else onAttach?.(selected);
                }}
              >
                <CatalogueIcon name="message" size={20} />
              </GlassOrb>
            )}
            {selectionVote && (
              <GlassOrb
                tone="info"
                aria-label="Apply to the selection"
                disabled={!selectionVote.onDone}
                onClick={selectionVote.onDone}
              >
                <CatalogueIcon name="check" size={20} />
              </GlassOrb>
            )}
          </>
        ) : (
          totals && <ReviewTotals totals={totals} label={totalsLabel(totals)} onOpen={openRatings} />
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
      {ratings && ratingsAnchor && (
        <AssetBrowserRatingsDialog
          ratings={ratings}
          anchor={ratingsAnchor}
          onClose={() => setRatingsAnchor(undefined)}
        />
      )}
    </div>
  );
}
