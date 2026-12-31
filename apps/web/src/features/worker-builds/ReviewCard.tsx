import { useContext, useEffect, useRef, useState } from 'react';
import { GlassButton } from '../../components/glass/Glass';
import {
  GlassReviewFrame,
  GlassReviewOrb,
  GlassReviewOutcome,
  GlassReviewPlay,
  ReviewGlyph,
  type ReviewVerdict,
} from '../../components/glass/GlassReviewCard';
import { ChatCovered } from '../build-chat/stop-composer-voice';
import { ReviewCardGrid } from './ReviewCardMedia';
import { ReviewCardNote } from './ReviewCardNote';
import { ReviewCardViewer } from './ReviewCardViewer';
import { ReviewCardPlay } from './ReviewCardPlay';
import { scrollToMessage } from './scroll-to-message';
import {
  chooseReviewVote,
  initialReviewDraft,
  letter,
  reviewDraftReady,
  reviewOutcome,
  roundLabel,
  type ReviewCardDraft,
  type ReviewCardItem,
  type ReviewCardProps,
} from './review-card-model';
export type { ReviewCardDraft, ReviewCardItem, ReviewCardProps } from './review-card-model';

export function ReviewCard(props: ReviewCardProps) {
  const {
    title,
    items,
    round,
    answer,
    onSubmit,
    collapsed,
    onToggleCollapsed,
    pendingCount,
    actions,
    onReply,
    disabled,
    draftLocked,
    dictationTarget,
    playUrl,
    onPlay,
    playable,
    playControl,
    advanceLabel,
    version,
  } = props;
  const [draft, setDraft] = useState(() => initialReviewDraft(props.initialDraft));
  const dirty = useRef(false);
  const incomingDraft = JSON.stringify(props.initialDraft);
  useEffect(() => {
    if (!dirty.current) setDraft(initialReviewDraft(props.initialDraft));
  }, [incomingDraft]);
  const latest = useRef(draft);
  latest.current = draft;
  const draftChanged = useRef(props.onDraftChange);
  draftChanged.current = props.onDraftChange;
  // Told at once, not after a render: a dictation cut short as the card goes away still adds its words.
  const change = (update: (current: ReviewCardDraft) => ReviewCardDraft) => {
    dirty.current = true;
    latest.current = update(latest.current);
    setDraft(latest.current);
    draftChanged.current?.(latest.current);
  };
  const covered = useContext(ChatCovered);
  const [dictating, setDictating] = useState(false);
  const [viewer, setViewer] = useState<number | 'play'>();
  const pressed = useRef<HTMLElement | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  const currentVersion = useRef(version);
  currentVersion.current = version;
  const previousVersion = useRef(version);
  useEffect(() => {
    if (previousVersion.current === version) return;
    previousVersion.current = version;
    const fresh = initialReviewDraft(props.initialDraft);
    const next = draftLocked ? fresh : { ...fresh, note: latest.current.note };
    setDraft(next);
    if (dirty.current) draftChanged.current?.(next);
    setViewer((current) => (current === 'play' ? current : undefined));
    setError('');
  }, [version]);
  const shown = answer ?? draft;
  const ready = reviewDraftReady(draft);
  const locked = sending || disabled;
  const onVote = (id: string, vote: ReviewVerdict) => {
    if (locked || draftLocked || answer) return;
    change((current) => ({ ...current, votes: chooseReviewVote(current.votes, id, vote, props.pick) }));
  };
  const onAgain = () => {
    if (draftLocked) return;
    change((current) => ({ ...current, again: !current.again }));
  };
  const onNote = (id: string, note: string) => {
    if (draftLocked) return;
    change((current) => ({ ...current, notes: { ...current.notes, [id]: note } }));
  };
  const onRoundNote = (note: string) => {
    if (draftLocked) return;
    change((current) => ({ ...current, note }));
  };
  const send = async (advance = false) => {
    if (active.current || !onSubmit || disabled || answer || (!ready && !advance)) return;
    const submittedVersion = version;
    active.current = true;
    setSending(true);
    setError('');
    try {
      await onSubmit(draft, advance);
      if (currentVersion.current === submittedVersion) setViewer(undefined);
    } catch (error) {
      const refused = error instanceof Error && 'status' in error && error.status === 403;
      if (currentVersion.current === submittedVersion)
        setError(refused ? 'You don’t have permission to answer this review.' : 'That answer did not send. Try again.');
    } finally {
      active.current = false;
      setSending(false);
    }
  };
  const groups = new Map<string, { items: ReviewCardItem[]; indexes: number[] }>();
  items.forEach((item, index) => {
    const key = item.group ?? '';
    const group = groups.get(key) ?? { items: [], indexes: [] };
    group.items.push(item);
    group.indexes.push(index);
    groups.set(key, group);
  });
  const footer =
    answer || !onSubmit ? null : (
      <ReviewCardNote
        label="Review note"
        value={draft.note}
        onChange={onRoundNote}
        dictationTarget={covered || collapsed || draftLocked || viewer !== undefined ? undefined : dictationTarget}
        onDictating={setDictating}
        again={draft.again}
        onAgain={onAgain}
        ready={ready}
        onSend={() => void send()}
        disabled={locked || !onSubmit}
        readOnly={draftLocked}
      />
    );
  const canAdvance =
    !draft.again &&
    !draft.note.trim() &&
    Object.values(draft.votes).every((vote) => vote === 'up') &&
    !Object.values(draft.notes).some((note) => note.trim());
  const headerActions = (
    <>
      {actions}
      {answer && onReply && (
        <GlassReviewOrb aria-label="Reply to this review" onClick={() => onReply()}>
          <ReviewGlyph name="reply" />
        </GlassReviewOrb>
      )}
      {onToggleCollapsed && (
        <GlassReviewOrb
          className="fold"
          aria-label={collapsed ? 'Open review' : 'Collapse review'}
          aria-expanded={!collapsed}
          onClick={onToggleCollapsed}
        >
          <ReviewGlyph name="fold" />
          {pendingCount !== undefined && pendingCount > 1 && (
            <span className="dot" role="img" aria-label={`${pendingCount} requests`}>
              {pendingCount}
            </span>
          )}
        </GlassReviewOrb>
      )}
    </>
  );
  return (
    <>
      <GlassReviewFrame
        title={title}
        heading={
          answer ? (
            <>
              <GlassReviewOutcome verdict={props.outcome ?? reviewOutcome(answer)} />
              {answer.again && (
                <span className="pill you" role="img" aria-label="Another round asked for">
                  <ReviewGlyph name="recycle" size={14} />
                </span>
              )}
            </>
          ) : (
            <span className="pill you">{roundLabel(round)}</span>
          )
        }
        actions={headerActions}
        covered={viewer !== undefined}
        collapsed={collapsed}
        answered={!!answer}
      >
        {[...groups.entries()].map(([group, contents]) => (
          <section key={group} aria-label={group || 'Review options'}>
            <ReviewCardGrid
              {...contents}
              draft={shown}
              answered={!!answer || !onSubmit}
              disabled={locked}
              voteDisabled={draftLocked}
              onOpen={(index, choice) => {
                pressed.current = choice;
                setViewer(index);
              }}
              onPick={(id) => onVote(id, 'up')}
            />
          </section>
        ))}
        {answer && (
          <>
            {items.map(
              (item, index) =>
                answer.notes[item.id] && (
                  <div className="rv-said" key={item.id}>
                    <span className="k">{letter(index)}</span>
                    {answer.notes[item.id]}
                  </div>
                ),
            )}
            {answer.note && <div className="rv-said">{answer.note}</div>}
          </>
        )}
        {(footer || playControl || playUrl || onPlay || playable) && (
          <div className="rv-bt">
            {playControl ??
              (playable ? (
                <ReviewCardPlay
                  {...props}
                  open={viewer === 'play'}
                  onOpen={(open) => setViewer(open ? 'play' : undefined)}
                />
              ) : (
                (playUrl || onPlay) && <GlassReviewPlay to={playUrl} onPlay={onPlay} />
              ))}{' '}
            {footer}
          </div>
        )}
        {!answer && advanceLabel && (
          <GlassButton size="sm" disabled={locked || dictating || !canAdvance} onClick={() => void send(true)}>
            {advanceLabel}
          </GlassButton>
        )}
        {props.children}
        {(props.error || error) && (
          <p role="alert" ref={scrollToMessage}>
            {props.error || error}
          </p>
        )}
      </GlassReviewFrame>
      {typeof viewer === 'number' && items[viewer] && (
        <ReviewCardViewer
          index={viewer}
          from={pressed.current}
          props={{ ...props, error: props.error || error }}
          draft={shown}
          locked={!!locked || !onSubmit}
          ready={ready}
          onClose={() => setViewer(undefined)}
          onStep={setViewer}
          onVote={onVote}
          onNote={onNote}
          onAgain={onAgain}
          onSend={() => void send()}
        />
      )}
    </>
  );
}
