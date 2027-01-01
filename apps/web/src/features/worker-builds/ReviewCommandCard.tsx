import type { ReactNode } from 'react';
import type { CommandAdvance, FidelityPhase } from '@ogm/contracts';
import { GlassRow } from '../../components/glass/Glass';
import { GlassMenuItem } from '../../components/glass/GlassChrome';
import { GlassReviewOutcome, GlassReviewOrb, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { withoutLinks, letterOf, isReviewDeck } from '../commands-inbox/review';
import { CheckedPlayLink } from '../commands-inbox/review-play-gate';
import { ReviewCard, type ReviewCardDraft } from './ReviewCard';
import { commandCardItems } from './command-card-adapter';
import { commandCardDraft } from './command-card-facts';
import { choiceTone } from './decision-choice';
import { useCommandCardAnswer, type CommandAnswerCallbacks } from './useCommandCardAnswer';
import { useReviewDictationTarget } from './useReviewDictationTarget';
import { RUNG_LABEL, ReviewPhases } from './ReviewPhases';
import { TicketScenes } from './TicketScenes';
import { commandSource, type ReviewCommand } from './review-command';
import { scrollToMessage } from './scroll-to-message';
import type { SentReview } from './useAnsweredReviews';
import { decisionIdentity } from './useHistorySending';
import './command-review-card.css';

const nextRung = (phase: FidelityPhase): CommandAdvance =>
  phase === 'mock' ? 'prototype' : phase === 'prototype' ? 'build' : 'ship';

export type ReviewCommandCardProps = CommandAnswerCallbacks & {
  command: ReviewCommand;
  readOnly?: boolean;
  disabled?: boolean;
  initialChoice?: { optionId?: string; note?: string };
  initialDraft?: Partial<ReviewCardDraft>;
  onDraftChange?(draft: ReviewCardDraft): void;
  round?: number;
  collapsed?: boolean;
  onToggleCollapsed?(): void;
  pendingCount?: number;
  actions?: ReactNode;
  answer?: SentReview;
  onReply?(itemId?: string): void;
};

export function ReviewCommandCard({
  command,
  readOnly,
  disabled,
  initialChoice,
  initialDraft,
  onDraftChange,
  round,
  collapsed,
  onToggleCollapsed,
  pendingCount,
  actions,
  answer,
  onReply,
  ...callbacks
}: ReviewCommandCardProps) {
  const sending = useCommandCardAnswer(command, callbacks);
  const dictationTarget = useReviewDictationTarget(command, callbacks.creatorId);
  const result = answer ?? sending.answer;
  const advance = command.phase ? nextRung(command.phase) : undefined;
  // A media review carries a shortlist of likes even when its Command takes one primary pick.
  return (
    <ReviewCard
      key={JSON.stringify([callbacks.creatorId, commandSource(command), ...decisionIdentity(command).slice(0, -1)])}
      title={
        withoutLinks(command.question) ||
        withoutLinks(command.summary ?? '') ||
        withoutLinks(command.title) ||
        'Decision'
      }
      round={round ?? command.taskRound}
      pick={isReviewDeck(command) ? 'many' : (command.pick ?? 'one')}
      version={command.version}
      items={commandCardItems(command)}
      answer={result ? commandCardDraft(result) : undefined}
      disabled={disabled}
      onSubmit={readOnly ? undefined : (draft, approve) => sending.submit(draft, approve ? advance : undefined)}
      initialDraft={{
        ...(initialChoice?.optionId ? { votes: { [initialChoice.optionId]: 'up' } } : {}),
        ...(initialChoice?.note ? { note: initialChoice.note } : {}),
        ...initialDraft,
      }}
      onDraftChange={onDraftChange}
      dictationTarget={dictationTarget}
      playControl={
        command.play_url && !command.options.some((option) => option.playable) ? (
          <CheckedPlayLink gameId={commandSource(command)} url={command.play_url} reviewCard />
        ) : undefined
      }
      collapsed={collapsed}
      onToggleCollapsed={onToggleCollapsed}
      pendingCount={pendingCount}
      actions={actions}
      onReply={onReply}
      error={sending.error}
      advanceLabel={advance && !readOnly ? `Approve → ${RUNG_LABEL[advance]}` : undefined}
    >
      {command.phase && <ReviewPhases phase={command.phase} />}
      {!('source' in command) && command.ticket && <TicketScenes gameId={command.game_id} ticket={command.ticket} />}
      {command.recommend && (
        <p className="worker-review-recommendation">
          Recommended: {letterOf(command.options, command.recommend)}:{' '}
          {withoutLinks(command.options.find(({ id }) => id === command.recommend)?.label ?? '')}
        </p>
      )}
      {sending.takenBy ? (
        <p role="status">{sending.takenBy}</p>
      ) : (
        sending.answer && <p role="status">Saved · sent to agent · Task state: {sending.ticketState}</p>
      )}
      {sending.advanceFailed && (
        <p role="alert" ref={scrollToMessage}>
          Answer saved. The phase advance is pending and will retry automatically.
        </p>
      )}
    </ReviewCard>
  );
}

export function ReviewHistoryRow({
  title,
  summary,
  choice,
  onClick,
  onReply,
}: {
  title: string;
  summary: string;
  choice?: string;
  onClick?: () => void;
  onReply?: () => void;
}) {
  const Row = onClick ? GlassMenuItem : GlassRow;
  return (
    <div className="history-part ogm-board">
      <Row className="worker-review-answered" onClick={onClick}>
        <strong>{title}</strong>
        {choice &&
          (choice === 'Looks right' || choice === 'Approved' ? (
            <GlassReviewOutcome verdict="up" />
          ) : choiceTone(choice) === 'wait' ? (
            <GlassReviewOutcome verdict="changes" />
          ) : choice === 'Thumbs down' || choice === 'Stopped' ? (
            <GlassReviewOutcome verdict="down" />
          ) : (
            <span className="pill done">{choice}</span>
          ))}
        {summary && summary !== choice && <span>{summary}</span>}
      </Row>
      {onReply && (
        <GlassReviewOrb aria-label="Reply to this review" onClick={onReply}>
          <ReviewGlyph name="reply" />
        </GlassReviewOrb>
      )}
    </div>
  );
}
