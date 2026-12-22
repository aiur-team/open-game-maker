import { useId } from 'react';

import { CatalogueIcon } from '../CatalogueIcon';
import { GlassOrb } from '../Glass';
import { BrowserReviewCircle } from './AssetBrowserCards';
import type { AssetBrowserOpenReview, AssetBrowserReview, AssetBrowserView } from './types';

/** The one circle that selects a whole album or view. It shows a shared rating until something in it is selected. */
export function SelectAllCircle({
  id,
  title,
  selected,
  selecting,
  review,
  onToggle,
}: {
  id?: string;
  title: string;
  selected?: boolean | 'mixed';
  selecting?: boolean;
  review?: AssetBrowserReview;
  onToggle(): void;
}) {
  const vote = selected ? undefined : review?.vote;
  const icon = selected === true ? 'check' : selected ? 'minus' : vote === 'want' ? 'like' : vote && 'dislike';
  return (
    <GlassOrb
      id={id}
      className="asset-browser-review-circle asset-browser-select-all"
      size="sm"
      aria-label={`Select all of ${title}`}
      aria-pressed={selected}
      aria-busy={selecting || undefined}
      disabled={selecting}
      data-vote={vote}
      onClick={onToggle}
    >
      {icon && <CatalogueIcon name={icon} size={16} />}
      {review?.note && <span className="asset-browser-review-note-dot" aria-hidden="true" />}
    </GlassOrb>
  );
}

/** How much the open view lists, and one control for all of it. */
export function AssetBrowserViewHead({ view, onReview }: { view: AssetBrowserView; onReview: AssetBrowserOpenReview }) {
  const id = useId();
  const { title, count, selected, selecting, review, onToggle } = view;
  return (
    <div className="asset-browser-view-head">
      <span aria-live="polite">{`${count.toLocaleString('en')} ${count === 1 ? 'asset' : 'assets'}`}</span>
      <label htmlFor={id}>{review ? 'Rate all' : selecting ? 'Selecting…' : 'Select all'}</label>
      {review ? (
        <BrowserReviewCircle id={id} action={`Rate all of ${title}`} review={review} onOpen={onReview} />
      ) : (
        <SelectAllCircle id={id} title={title} selected={selected} selecting={selecting} onToggle={onToggle} />
      )}
    </div>
  );
}
