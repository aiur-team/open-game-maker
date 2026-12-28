import { useState } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb, GlassPane } from '../Glass';
import { BrowserImage, BrowserReviewCount, itemArtKey, itemImage } from './AssetBrowserCards';
import { AssetBrowserRatingsDialog } from './AssetBrowserRatings';
import { AssetBrowserVoteButtons } from './AssetBrowserVoteButtons';
import type {
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReviewTotals,
  GlassAssetBrowserProps,
} from './types';

type Props = Pick<
  GlassAssetBrowserProps,
  | 'selected'
  | 'reviewQueue'
  | 'reviewTotals'
  | 'ratings'
  | 'onClear'
  | 'selectionVote'
  | 'onSelectionNote'
  | 'done'
  | 'audioLayout'
> & { openReview: AssetBrowserOpenReview };

/** What has been rated so far. It opens the ratings themselves where they can still change. */
function ReviewTotals({
  totals: { up, down, notes },
  onOpen,
}: {
  totals: AssetBrowserReviewTotals;
  onOpen?(anchor: HTMLElement): void;
}) {
  const label = [`${up} thumbs up, ${down} thumbs down`, notes && `${notes} ${notes === 1 ? 'note' : 'notes'}`]
    .filter(Boolean)
    .join(', ');
  const counts = (
    <>
      <BrowserReviewCount of="up" count={up} />
      <BrowserReviewCount of="down" count={down} />
      {notes > 0 && <BrowserReviewCount of="notes" count={notes} />}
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

/** A whole category counts for every asset in it. */
export const assetTotal = (selected: readonly AssetBrowserItem[]) =>
  selected.reduce((sum, { count = 1 }) => sum + count, 0);

const nothingRated: AssetBrowserReviewTotals = { up: 0, down: 0, notes: 0 };

/** The selection and its actions, or, with nothing selected, what has been rated so far. */
export function AssetBrowserSelection({
  selected,
  reviewQueue,
  reviewTotals: totals = nothingRated,
  ratings,
  onClear,
  selectionVote,
  onSelectionNote,
  done,
  audioLayout,
  openReview,
}: Props) {
  const [ratingsAnchor, setRatingsAnchor] = useState<HTMLElement>();
  // The list keeps its place beside this button while its last rating is being changed.
  const openRatings = ratings?.entries.length || ratingsAnchor ? setRatingsAnchor : undefined;
  const rated = totals.up + totals.down + totals.notes > 0;
  if (!selected.length && !reviewQueue && !rated && !ratingsAnchor) return null;
  return (
    <div
      className="asset-browser-selection-frame"
      data-bulk={selected.length > 0}
      data-votes={selected.length > 0 && !!selectionVote}
    >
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
              <b>{assetTotal(selected)}</b>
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
            {onSelectionNote && (
              <GlassOrb
                aria-label="Add a note to the selection"
                onClick={(event) => openReview(onSelectionNote(selected), event.currentTarget)}
              >
                <CatalogueIcon name="message" size={20} />
              </GlassOrb>
            )}
            {done && (
              <GlassOrb tone="info" aria-label={done.label} disabled={!done.onDone} onClick={done.onDone}>
                <CatalogueIcon name="check" size={20} />
              </GlassOrb>
            )}
          </>
        ) : (
          <ReviewTotals totals={totals} onOpen={openRatings} />
        )}
        {!selected.length && reviewQueue && (
          <GlassOrb
            tone="info"
            className="asset-browser-send-reviews"
            aria-label={`Send ${reviewQueue.count} ${reviewQueue.count === 1 ? 'review' : 'reviews'} to ${reviewQueue.destination}`}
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
