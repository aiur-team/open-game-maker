import { useRef } from 'react';

import { GlassReviewPlay, GlassReviewViewer } from '../../components/glass/GlassReviewCard';
import { ReviewPlay, type ReviewPlayHandle } from './ReviewPlay';
import type { ReviewCardProps } from './review-card-model';

/** The card's own build: its Play button, and the game over the whole screen while it plays. */
export function ReviewCardPlay({
  title,
  items,
  playable,
  open,
  onOpen,
}: ReviewCardProps & { open: boolean; onOpen(open: boolean): void }) {
  const place = useRef<HTMLSpanElement>(null);
  const play = useRef<ReviewPlayHandle>(null);
  const close = () => void (play.current?.leave() ?? Promise.resolve()).then(() => onOpen(false));
  return (
    <span className="review-card-play" ref={place}>
      <GlassReviewPlay onPlay={() => onOpen(true)} />
      {open && (
        <GlassReviewViewer title={title} onClose={close} backdropClassName="review-play-scrim">
          <div className="vw-m">
            <ReviewPlay
              handle={play}
              picture={items.find((item) => item.image)?.image}
              from={place.current?.closest('.review-card-root')?.querySelector<HTMLElement>('.choice')}
            >
              {playable}
            </ReviewPlay>
          </div>
        </GlassReviewViewer>
      )}
    </span>
  );
}
