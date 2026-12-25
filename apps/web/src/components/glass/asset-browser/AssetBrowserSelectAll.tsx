import { useId } from 'react';

import { BrowserReviewCircle, SelectAllCircle } from './AssetBrowserCards';
import type { AssetBrowserOpenReview, AssetBrowserView } from './types';

/** How much the open view lists, and, while several assets are being selected, one control for all of it. */
export function AssetBrowserViewHead({
  view,
  bulk,
  onReview,
}: {
  view: AssetBrowserView;
  bulk: boolean;
  onReview: AssetBrowserOpenReview;
}) {
  const id = useId();
  const { title, count, selected, selecting, review, onToggle } = view;
  return (
    <div className="asset-browser-view-head">
      <span aria-live="polite">{`${count.toLocaleString('en')} ${count === 1 ? 'asset' : 'assets'}`}</span>
      {bulk && (
        <>
          <label htmlFor={id}>{review ? 'Rate all' : selecting ? 'Selecting…' : 'Select all'}</label>
          {review ? (
            <BrowserReviewCircle id={id} action={`Rate all of ${title}`} review={review} onOpen={onReview} />
          ) : (
            <SelectAllCircle id={id} title={title} selected={selected} selecting={selecting} onToggle={onToggle} />
          )}
        </>
      )}
    </div>
  );
}
