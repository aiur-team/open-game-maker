import { useState } from 'react';
import type { ReviewVerdict } from '../../components/glass/GlassReviewCard';
import {
  GlassReviewOrb,
  GlassReviewPlay,
  GlassReviewViewer,
  ReviewGlyph,
} from '../../components/glass/GlassReviewCard';
import { closeFullscreenTrailer, GlassTrailer } from '../../components/glass';
import { GlassBoardButton } from '../../components/glass/GlassBoard';
import { apiMediaProps } from '../../lib/api/origin';
import { type ReviewCardDraft, type ReviewCardProps, letter } from './review-card-model';
import { ReviewAudio } from './ReviewCardMedia';
import { ReviewCardNote } from './ReviewCardNote';
import { scrollToMessage } from './scroll-to-message';

export function ReviewCardViewer({
  index,
  props,
  draft,
  locked,
  ready,
  onClose,
  onStep,
  onVote,
  onNote,
  onAgain,
  onSend,
}: {
  index: number;
  props: ReviewCardProps;
  draft: ReviewCardDraft;
  locked: boolean;
  ready: boolean;
  onClose(): void;
  onStep(index: number): void;
  onVote(id: string, vote: ReviewVerdict): void;
  onNote(id: string, note: string): void;
  onAgain(): void;
  onSend(): void;
}) {
  const [playing, setPlaying] = useState(false);
  const [big, setBig] = useState(false);
  const { items, title, answer, onReply, dictationTarget, draftLocked } = props;
  const item = items[index]!;
  const vote = draft.votes[item.id];
  const name = letter(index);
  const original =
    item.group && !item.original
      ? items.find((candidate) => candidate.group === item.group && candidate.original)
      : undefined;
  const media =
    playing && item.playable ? (
      item.playable
    ) : item.video ? (
      <GlassTrailer label={item.label} controls autoPlay loop {...apiMediaProps(item.video)} />
    ) : item.image ? (
      <GlassBoardButton
        className="vw-zoom"
        aria-label={big ? 'Fit picture' : 'Zoom picture'}
        aria-pressed={big}
        onClick={() => setBig(!big)}
      >
        <img {...apiMediaProps(item.image)} alt={item.label} />
      </GlassBoardButton>
    ) : (
      <span>{item.label}</span>
    );
  const step = (offset: number) => {
    setPlaying(false);
    setBig(false);
    onStep((index + offset + items.length) % items.length);
  };
  return (
    <GlassReviewViewer title={item.label || title} onClose={onClose}>
      <div className={`vw-m ${big ? 'big' : ''}`}>
        {original?.image ? (
          <div className="rv-compare">
            <img {...apiMediaProps(original.image)} alt={original.label} />
            {media}
          </div>
        ) : (
          media
        )}
        <ReviewAudio item={item} />
        {item.detail}
      </div>
      {(items.length > 1 || item.playable) && (
        <div className="vw-nav">
          {items.length > 1 && (
            <GlassReviewOrb large className="vw-s prev" aria-label="Previous" onClick={() => step(-1)}>
              <ReviewGlyph name="back" size={22} />
            </GlassReviewOrb>
          )}
          {item.playable && !playing && (
            <GlassReviewPlay
              onPlay={() => {
                closeFullscreenTrailer();
                setPlaying(true);
              }}
            />
          )}
          {items.length > 1 && (
            <GlassReviewOrb large className="vw-s next" aria-label="Next" onClick={() => step(1)}>
              <ReviewGlyph name="next" size={22} />
            </GlassReviewOrb>
          )}
        </div>
      )}
      <div className="rv vw-p pane strong">
        <div className="vw-v">
          {items.length > 1 && <span className="k name">{name}</span>}
          {answer || item.original ? (
            <>
              {vote && (
                <span
                  className={`k ${vote}`}
                  role="img"
                  aria-label={`${name}, ${vote === 'up' ? 'thumbs up' : vote === 'down' ? 'thumbs down' : 'needs changes'}`}
                >
                  <ReviewGlyph name={vote} />
                </span>
              )}
              <span className="vw-n">{draft.notes[item.id]}</span>
              {onReply && (
                <GlassReviewOrb
                  aria-label="Reply to this picture"
                  onClick={() => {
                    onClose();
                    onReply(item.id);
                  }}
                >
                  <ReviewGlyph name="reply" />
                </GlassReviewOrb>
              )}
            </>
          ) : (
            <>
              <GlassReviewOrb
                large
                className={vote === 'up' ? 'go' : ''}
                aria-label={`${name}, thumbs up`}
                aria-pressed={vote === 'up'}
                disabled={locked || draftLocked}
                onClick={() => onVote(item.id, 'up')}
              >
                <ReviewGlyph name="up" size={22} />
              </GlassReviewOrb>
              <GlassReviewOrb
                large
                className={vote === 'down' ? 'rec' : ''}
                aria-label={`${name}, thumbs down`}
                aria-pressed={vote === 'down'}
                disabled={locked || draftLocked}
                onClick={() => onVote(item.id, 'down')}
              >
                <ReviewGlyph name="down" size={22} />
              </GlassReviewOrb>
              <GlassBoardButton
                className="btn sm"
                aria-pressed={vote === 'changes'}
                disabled={locked || draftLocked}
                onClick={() => onVote(item.id, 'changes')}
              >
                Needs changes
              </GlassBoardButton>
            </>
          )}
        </div>
        {!answer && !item.original && (
          <ReviewCardNote
            key={item.id}
            perItem
            label={`Note on ${name}`}
            value={draft.notes[item.id] ?? ''}
            onChange={(note) => onNote(item.id, note)}
            dictationTarget={draftLocked ? undefined : dictationTarget}
            again={draft.again}
            onAgain={onAgain}
            ready={ready}
            onSend={onSend}
            disabled={locked}
            readOnly={draftLocked}
          />
        )}
        {props.error && (
          <p role="alert" ref={scrollToMessage}>
            {props.error}
          </p>
        )}
      </div>
    </GlassReviewViewer>
  );
}
