import { Icon } from '../../components/Icon';
import { useState } from 'react';
import { apiMediaProps } from '../../lib/api/origin';
import type { ReviewCard } from './model';
import { taskImageForCard, type TaskImage } from './taskImages';

export function ReviewThumbnail({ card, cover, work }: { card: ReviewCard; cover?: string | null; work?: TaskImage }) {
  const image = taskImageForCard(card, work);
  const fallbackIcon = image?.clip
    ? 'play'
    : 'review' in card && card.review.kind !== 'standalone-preview' && card.review.round.category === 'art'
      ? 'picture'
      : 'chat';
  return <TaskThumbnail image={image?.url} clip={image?.clip} cover={cover} fallbackIcon={fallbackIcon} />;
}

export function TaskThumbnail({
  image: source,
  clip = false,
  cover,
  fallbackIcon = 'chat',
}: {
  image?: string;
  clip?: boolean;
  cover?: string | null;
  fallbackIcon?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [failedCover, setFailedCover] = useState<string>();
  const image = source === failedUrl ? undefined : source;
  const gameCover = cover && cover !== failedCover ? cover : undefined;
  return (
    <span className="studio-review-thumb">
      {image ? (
        clip ? (
          <video
            {...apiMediaProps(image)}
            muted
            playsInline
            preload="metadata"
            onLoadedMetadata={(event) => {
              if (event.currentTarget.duration > 0.01) event.currentTarget.currentTime = 0.01;
            }}
            aria-hidden="true"
            onError={() => setFailedUrl(image)}
          />
        ) : (
          <img {...apiMediaProps(image)} alt="" onError={() => setFailedUrl(image)} />
        )
      ) : (
        <span className="studio-review-thumb-fallback">
          {gameCover ? (
            <img {...apiMediaProps(gameCover)} alt="" onError={() => setFailedCover(gameCover)} />
          ) : (
            <Icon name={fallbackIcon} />
          )}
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
