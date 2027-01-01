import type { CSSProperties } from 'react';
import { GlassReviewChoice, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { apiMediaProps } from '../../lib/api/origin';
import type { ReviewCardDraft, ReviewCardItem } from './review-card-model';
import { letter } from './review-card-model';

export function ReviewThumbnail({ item, single }: { item: ReviewCardItem; single: boolean }) {
  return (
    <>
      {item.image ? (
        <img {...apiMediaProps(item.image)} alt={item.label} />
      ) : (
        <span className="choice-label">{item.label}</span>
      )}
      {(item.video || (item.playable && item.image)) && (
        <span className="vid">
          <ReviewGlyph name="play" size={single ? 64 : 32} strokeWidth={1.8} />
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
  voteDisabled,
  onOpen,
  onPick,
}: {
  items: ReviewCardItem[];
  indexes: number[];
  draft: ReviewCardDraft;
  answered?: boolean;
  disabled?: boolean;
  voteDisabled?: boolean;
  onOpen(index: number, choice: HTMLElement): void;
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
            voteDisabled={voteDisabled}
            onOpen={(choice) => onOpen(indexes[index]!, choice)}
            onPick={() => onPick(item.id)}
          >
            <ReviewThumbnail item={item} single={items.length === 1} />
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
