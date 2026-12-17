import { useState } from 'react';

import type { CreatorCommand } from '@ogm/contracts';

import { GlassButton, GlassDialog, GlassOrb, GlassStatus } from '../../components/glass';
import { CommandOptions } from './CommandOptions';
import { answerCommand } from './commands';
import { withoutLinks } from './review';
import { isReviewDeck, ReviewDeck } from './ReviewDeck';
import { ReportReview } from './ReportReview';
import '../build-chat/conversation-modal.css';
import './commands-inbox.css';
import './decision-deck.css';
import { Icon } from '../../components/Icon';
import { rememberScopedAnswer } from '../worker-builds/useAnsweredReviews';

// The menu's decision modal (#596): one open decision at a time, from any of the creator's games. Once it is answered
// the deck offers the next open decision in the menu's order, so the creator walks the whole inbox without going back
// to the list. The decision on screen is kept as it was opened: the inbox refetches after an answer and drops it. What is next is read from that
// refetched list, so a decision answered elsewhere meanwhile is never offered.
export function DecisionDeck({
  commands,
  first,
  onClose,
  owner,
}: {
  commands: readonly CreatorCommand[];
  first: CreatorCommand;
  onClose(): void;
  owner?: { creatorId: string; sessionId?: string };
}) {
  const [current, setCurrent] = useState(first);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [choice, setChoice] = useState<{ key: string; label: string }>();

  const done = answered.has(keyOf(current));
  const currentIndex = commands.findIndex((command) => keyOf(command) === keyOf(current));
  const ordered =
    current.report && currentIndex >= 0
      ? [...commands.slice(currentIndex + 1), ...commands.slice(0, currentIndex)]
      : commands;
  const next = ordered.find((command) => keyOf(command) !== keyOf(current) && !answered.has(keyOf(command)));
  const markAnswered = () => setAnswered((before) => new Set(before).add(keyOf(current)));
  const answer = async (optionId: string, review?: import('@ogm/contracts').CommandReview) => {
    setSending(true);
    setError(undefined);
    try {
      const result = owner
        ? await answerCommand(current.game_id, current, optionId, review, owner.creatorId)
        : review
          ? await answerCommand(current.game_id, current, optionId, review)
          : await answerCommand(current.game_id, current, optionId);
      const label = withoutLinks(current.options.find((option) => option.id === optionId)?.label ?? optionId);
      if (owner && (!review || result === 'ledger-pending'))
        rememberScopedAnswer(
          owner.creatorId,
          owner.sessionId,
          current,
          {
            ...(review ?? { likes: [optionId], dislikes: [] }),
            optionId,
            choice: `Picked ${label}`,
          },
          result === 'ledger-pending',
        );
      setChoice({ key: keyOf(current), label });
      markAnswered();
    } catch {
      setError('That answer did not send. Try again.');
    } finally {
      setSending(false);
    }
  };

  if (current.report) {
    return (
      <GlassDialog
        title="Bug report"
        className="report-review-dialog"
        onClose={onClose}
        renderHeading={(title, id) => (
          <span id={id} hidden>
            {title}
          </span>
        )}
      >
        <ReportReview
          key={keyOf(current)}
          gameId={current.game_id}
          command={current}
          creatorId={owner?.creatorId}
          onClose={onClose}
          onAnswered={markAnswered}
          onNext={next ? () => setCurrent(next) : undefined}
        />
      </GlassDialog>
    );
  }

  return (
    <GlassDialog
      backdropClassName="job-conversation-backdrop"
      title={current.summary ?? current.title}
      className="conversation-dialog decision-deck"
      onClose={onClose}
    >
      <GlassOrb className="conversation-dialog-close" size="sm" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <div className="decision-deck-body" data-decision-pending={!done && !isReviewDeck(current) ? '' : undefined}>
        <p className="commands-inbox-question">{withoutLinks(current.question)}</p>
        {current.ticket && (
          <p>
            Ticket {current.ticket} · Command {current.decision_id}
          </p>
        )}
        {done && choice?.key === keyOf(current) && <GlassStatus tone="done">Picked {choice.label}</GlassStatus>}
        {isReviewDeck(current) ? (
          <ReviewDeck
            key={keyOf(current)}
            gameId={current.game_id}
            command={current}
            owner={owner}
            onAnswered={markAnswered}
          />
        ) : (
          <CommandOptions
            key={`${keyOf(current)}:${current.version}`}
            command={current}
            disabled={sending || done}
            onAnswer={(optionId, review) => void answer(optionId, review)}
          />
        )}
        {error && (
          <p className="review-deck-error" role="alert">
            {error}
          </p>
        )}
        {/* A refused answer (one answered elsewhere, say) must not trap the walk on it. */}
        {(done || error) && next && (
          <GlassButton
            className="decision-deck-next"
            onClick={() => {
              // A decision left behind (answered, or refused) is not walked to again.
              markAnswered();
              setError(undefined);
              setCurrent(next);
            }}
          >
            Next decision
          </GlassButton>
        )}
      </div>
    </GlassDialog>
  );
}

// Each game has its own aiur instance, so a decision is named by its game as well as its id.
function keyOf(command: CreatorCommand): string {
  return `${command.game_id}:${command.decision_id}`;
}
