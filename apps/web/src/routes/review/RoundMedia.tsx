import { apiMediaProps } from '../../lib/api/origin';
import type { ReactNode } from 'react';
import { MediaMeta } from '../../features/worker-builds/MediaMeta';
import type { Round } from './RoundReviews';
import { blobUrl } from '../../lib/blob-url';
import './round-media.css';

type Item = Round['media'][number];

function MediaItem({ item }: { item: Item }) {
  const url = item.id ? blobUrl(item.id) : item.url;
  const media = (
    <div className="review-deck-playable worker-review-media">
      {item.kind === 'still' ? (
        <img
          className="review-deck-media"
          {...apiMediaProps(url)}
          alt={item.role === 'target' ? 'Concept target' : 'Review'}
        />
      ) : item.kind === 'audio' ? (
        <audio {...apiMediaProps(url)} controls aria-label="Review audio" />
      ) : (
        <video
          className="review-deck-media"
          style={{ pointerEvents: 'auto' }}
          {...apiMediaProps(url)}
          controls
          playsInline
          autoPlay
          muted
          loop
        />
      )}
    </div>
  );
  if (!item.meta || item.kind === 'audio') return media;
  return (
    <figure className="worker-review-figure">
      {media}
      <MediaMeta meta={item.meta} />
    </figure>
  );
}

export function RoundMedia({ media, playable }: { media: readonly Item[]; playable?: ReactNode }) {
  const target = media.find((item) => item.kind === 'still' && item.role === 'target');
  const primary = media.find((item) => item.role !== 'target' && (item.kind === 'still' || item.kind === 'clip'));
  const comparePlayable = Boolean(target && !primary && playable);
  const compared = Boolean(target && (primary || playable));
  return (
    <>
      {target && compared && (
        <div className="worker-review-compare" aria-label="Concept target and review">
          <MediaItem item={target} />
          {primary ? <MediaItem item={primary} /> : playable}
        </div>
      )}
      {media
        .filter((item) => !compared || (item !== target && item !== primary))
        .map((item, index) => (
          <MediaItem key={`${item.id ?? item.url}:${index}`} item={item} />
        ))}
      {!comparePlayable && playable}
    </>
  );
}
