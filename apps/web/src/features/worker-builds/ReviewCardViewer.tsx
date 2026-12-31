import { useRef, useState, type PointerEvent } from 'react';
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
import { ReviewPlay, type ReviewPlayHandle } from './ReviewPlay';
import { ReviewAudio } from './ReviewCardMedia';
import { ReviewCardNote } from './ReviewCardNote';
import { scrollToMessage } from './scroll-to-message';

/** As far as the chat sheet's own swipe. */
const SWIPE = 48;
/** The height of a browser's video control bar, where a sideways drag scrubs. */
const CONTROL_BAR = 56;

export function ReviewCardViewer({
  index,
  from,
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
  /** The card's picture that was pressed. */
  from?: HTMLElement | null;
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
  // A build opens playing: one tap from its card into the game.
  const [playing, setPlaying] = useState(Boolean(props.items[index]?.playable));
  const [opened] = useState(index);
  const play = useRef<ReviewPlayHandle>(null);
  const close = () => (play.current ? void play.current.leave().then(onClose) : onClose());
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
      <ReviewPlay key={item.id} handle={play} picture={item.image} from={index === opened ? from : undefined}>
        {item.playable}
      </ReviewPlay>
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
  // A finger swiped sideways changes the option, as Previous and Next do. Not a mouse, not on a zoomed picture (it
  // pans), and not from a video's own control bar (its scrubber drags sideways).
  const swipeFrom = useRef<{ x: number; y: number }>(undefined);
  const swipe = {
    onPointerDown: ({ pointerType, target, clientX, clientY }: PointerEvent) => {
      const video = (target as Element).closest('video');
      const onControls = video !== null && clientY > video.getBoundingClientRect().bottom - CONTROL_BAR;
      swipeFrom.current =
        pointerType !== 'mouse' && !big && items.length > 1 && !onControls ? { x: clientX, y: clientY } : undefined;
    },
    onPointerUp: ({ clientX, clientY }: PointerEvent) => {
      const start = swipeFrom.current;
      swipeFrom.current = undefined;
      if (!start) return;
      const across = clientX - start.x;
      if (Math.abs(across) >= SWIPE && Math.abs(across) > 2 * Math.abs(clientY - start.y)) step(across < 0 ? 1 : -1);
    },
    onPointerCancel: () => {
      swipeFrom.current = undefined;
    },
  };
  return (
    <GlassReviewViewer
      title={item.label || title}
      onClose={close}
      backdropClassName={playing ? 'review-play-scrim' : undefined}
    >
      <div
        className={`vw-m ${big ? 'big' : ''}`}
        // sideways drags are a swipe to the next option; a zoomed picture pans both ways
        style={{ touchAction: big ? 'auto' : 'pan-y' }}
        {...swipe}
      >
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
