import type { CSSProperties } from 'react';
import { GlassButton } from '../../components/glass/Glass';
import { GlassReviewChoice, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { apiMediaProps } from '../../lib/api/origin';
import type { ReviewCardDraft, ReviewCardItem } from './review-card-model';
import { letter } from './review-card-model';

export function ReviewPlay({ onPlay, url }: { onPlay?(): void; url?: string }) {
  return (
    <GlassButton
      size="sm"
      material="canvas"
      onClick={
        onPlay ??
        (() => {
          if (url) window.open(url, '_blank', 'noopener,noreferrer');
        })
      }
    >
      <ReviewGlyph name="play" />
      Play
    </GlassButton>
  );
}

export function ReviewThumbnail({ item }: { item: ReviewCardItem }) {
  return (
    <>
      {item.image ? (
        <img {...apiMediaProps(item.image)} alt={item.label} />
      ) : (
        <span className="choice-label">{item.label}</span>
      )}
      {item.video && (
        <span className="vid">
          <ReviewGlyph name="play" size={32} />
        </span>
      )}
    </>
  );
}

export function ReviewAudio({ item }: { item: ReviewCardItem }) {
  return (
    <>
      {[...(item.audio ? [item.audio] : []), ...(item.audioClips ?? [])].map((url, index) => (
        <div className="rv-snd" key={`${url}:${index}`}>
          <audio controls {...apiMediaProps(url)} aria-label={`${item.label} audio${index ? ` ${index + 1}` : ''}`} />
        </div>
      ))}
    </>
  );
}

export function ReviewCardGrid({
  items,
  indexes,
  draft,
  answered,
  disabled,
  onOpen,
  onPick,
}: {
  items: ReviewCardItem[];
  indexes: number[];
  draft: ReviewCardDraft;
  answered?: boolean;
  disabled?: boolean;
  onOpen(index: number): void;
  onPick(id: string): void;
}) {
  return (
    <>
      <div
        className={`rv-ab n${Math.min(items.length, 3)}`}
        style={{ '--n': Math.min(items.length, 6) } as CSSProperties}
      >
        {items.map((item, index) => (
          <GlassReviewChoice
            key={item.id}
            letter={letter(indexes[index]!)}
            label={item.label}
            original={item.original}
            single={items.length === 1}
            verdict={draft.votes[item.id]}
            answered={answered}
            disabled={disabled}
            onOpen={() => onOpen(indexes[index]!)}
            onPick={() => onPick(item.id)}
          >
            <ReviewThumbnail item={item} />
          </GlassReviewChoice>
        ))}
      </div>
      {items
        .filter((item) => item.audio || item.audioClips?.length || item.detail)
        .map((item) => (
          <div key={item.id}>
            <ReviewAudio item={item} />
            {item.detail}
          </div>
        ))}
    </>
  );
}
