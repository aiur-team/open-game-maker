import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ReviewCardDraft } from '../worker-builds/ReviewCard';
import type { GameCommand } from '@ogm/contracts';
import { ReviewCommandCard } from '../worker-builds/ReviewCommandCard';
import { rememberScopedAnswer } from '../worker-builds/useAnsweredReviews';
import { beginDeckSend, finishDeckSend, useReviewDraft, keepCardDraft, useServerDrafts } from './drafts';

/** The legacy review URL and decision walk use the same card as the ticket and request list. */
type ReviewDeckProps = {
  gameId: string;
  command: GameCommand;
  onAnswered?(choice?: string): void;
  voice?: ReactNode;
  owner?: { creatorId: string; sessionId?: string };
  onSendingChange?(sending: boolean): void;
  correcting?: boolean;
  readOnly?: boolean;
};

export function ReviewDeck(props: ReviewDeckProps) {
  const { command, gameId, owner } = props;
  return (
    <ReviewDeckCard
      key={JSON.stringify([
        owner?.creatorId,
        owner?.sessionId,
        gameId,
        command.ticket,
        command.job_id,
        command.command_id,
        command.decision_id,
        command.version,
      ])}
      {...props}
    />
  );
}

function ReviewDeckCard({
  gameId,
  command,
  onAnswered,
  voice,
  owner,
  onSendingChange,
  correcting = false,
  readOnly = false,
}: ReviewDeckProps) {
  const draftLoading = useServerDrafts(gameId);
  const prior = useReviewDraft(command);
  const notified = useRef(false);
  const token = useRef<string | undefined>(undefined);
  const [reopenVersion] = useState(prior.sentChoice);
  useEffect(() => {
    if (prior.sent && !prior.pendingToken && (!correcting || prior.sentChoice !== reopenVersion) && !notified.current) {
      notified.current = true;
      onAnswered?.(prior.sentChoice);
    }
  }, [prior.sent, correcting, onAnswered, prior.sentChoice, prior.pendingToken, reopenVersion]);
  const reviewCommand = { ...command, game_id: gameId, game_title: '' };
  const initialDraft: Partial<ReviewCardDraft> = {
    note: prior.deck.note,
    again: prior.deck.reReview,
    votes: {
      ...(prior.picture ? { [prior.picture]: 'up' as const } : {}),
      ...Object.fromEntries(
        prior.deck.cards.map(({ optionId, verdict, reason }) => [
          optionId,
          verdict === 'like' ? 'up' : reason?.startsWith('Needs changes') ? 'changes' : 'down',
        ]),
      ),
    },
    notes: Object.fromEntries(
      prior.deck.cards.flatMap(({ optionId, reason }) =>
        reason ? [[optionId, reason.replace(/^Needs changes(?:: )?/, '')]] : [],
      ),
    ),
  };
  return (
    <ReviewCommandCard
      key={JSON.stringify([owner?.creatorId, owner?.sessionId, gameId, command.decision_id, command.version])}
      command={reviewCommand}
      useJobEndpoint
      creatorId={owner?.creatorId}
      readOnly={readOnly || Boolean(prior.pendingToken && token.current === undefined) || (prior.sent && !correcting)}
      disabled={Boolean(owner && draftLoading)}
      actions={voice}
      initialChoice={{ optionId: prior.picture, note: prior.deck.note }}
      initialDraft={initialDraft}
      onDraftChange={(draft) => {
        if (correcting || !prior.sent) keepCardDraft(gameId, command, draft);
      }}
      onSendingChange={onSendingChange}
      onSend={{
        start() {
          token.current = beginDeckSend(command);
        },
        result(review, pending) {
          if (!token.current || !finishDeckSend(command, token.current, review.choice ?? 'Review saved')) return;
          token.current = undefined;
          if (owner) rememberScopedAnswer(owner.creatorId, owner.sessionId, reviewCommand, review, pending);
        },
        settled() {
          if (!token.current) return;
          finishDeckSend(command, token.current);
          token.current = undefined;
        },
      }}
      onAnswered={(review) => {
        notified.current = true;
        onAnswered?.(review.choice);
      }}
    />
  );
}

/** Media-bearing Commands use the review path, even when options mix text and pictures. */
export function isReviewDeck(command: GameCommand): boolean {
  return command.options.some(
    ({ media, playable, audio, audioClips }) => !!(media || playable || audio || audioClips?.length),
  );
}
