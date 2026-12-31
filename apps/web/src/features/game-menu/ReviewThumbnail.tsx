import { useState } from 'react';
import { GlassTaskKindTile, type GlassTaskKind } from '../../components/glass';
import { markPortraitImage } from '../../components/glass/GlassWorkCard';
import { apiMediaProps } from '../../lib/api/origin';
import type { ReviewCard } from './model';
import { taskImageForCard, type TaskImage } from './taskImages';

export function cardKind(card: ReviewCard, work?: TaskImage): GlassTaskKind {
  if (taskImageForCard(card, work)?.clip) return 'Video';
  return 'review' in card && card.review.kind !== 'standalone-preview' && card.review.round.category === 'art'
    ? 'Image'
    : 'Question';
}

export function ReviewThumbnail({ card, cover, work }: { card: ReviewCard; cover?: string | null; work?: TaskImage }) {
  const image = taskImageForCard(card, work);
  return <TaskThumbnail image={image?.url} clip={image?.clip} cover={cover} kind={cardKind(card, work)} />;
}

/** The task preview tile's media: the work's still or clip, else (unless words-only) the game cover or the kind's tile. */
export function TaskThumbnail({
  image: source,
  clip = false,
  cover,
  kind,
}: {
  image?: string;
  clip?: boolean;
  cover?: string | null;
  kind: GlassTaskKind;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [failedCover, setFailedCover] = useState<string>();
  const image = source === failedUrl ? undefined : source;
  const gameCover = cover && cover !== failedCover ? cover : undefined;
  if (image && clip)
    return (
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
    );
  if (image)
    return (
      <img
        key={image}
        {...apiMediaProps(image)}
        alt=""
        onLoad={markPortraitImage}
        onError={() => setFailedUrl(image)}
      />
    );
  // A words-only question has no media of its own: no stand-in picture, its letters stand free (#4919).
  if (kind === 'Question' && !source) return null;
  if (gameCover) return <img {...apiMediaProps(gameCover)} alt="" onError={() => setFailedCover(gameCover)} />;
  return <GlassTaskKindTile kind={kind} />;
}
