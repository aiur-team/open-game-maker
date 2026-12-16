import { Icon } from '../../components/Icon';
import { useState } from 'react';
import { apiMediaProps } from '../../lib/api/origin';
import type { ReviewCard } from './model';

export function ReviewThumbnail({ card, cover }: { card: ReviewCard; cover?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [failedCover, setFailedCover] = useState<string>();
  const image = card.image === failedUrl ? undefined : card.image;
  const clip =
    'review' in card &&
    card.review.kind !== 'standalone-preview' &&
    card.review.round.media.find((item) => item.role !== 'target' && (item.kind === 'still' || item.kind === 'clip'))
      ?.kind === 'clip';
  return (
    <span className="studio-review-thumb">
      {image ? (
        clip ? (
          <video
            {...apiMediaProps(image)}
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            onError={() => setFailedUrl(image)}
          />
        ) : (
          <img {...apiMediaProps(image)} alt="" onError={() => setFailedUrl(image)} />
        )
      ) : (
        <span className="studio-review-thumb-fallback">
          {cover && cover !== failedCover && (
            <img {...apiMediaProps(cover)} alt="" onError={() => setFailedCover(cover)} />
          )}
          <Icon name="chat" />
        </span>
      )}
      {image && clip && (
        <span className="studio-review-play">
          <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l10.5-6.5z" />
          </svg>
        </span>
      )}
    </span>
  );
}
