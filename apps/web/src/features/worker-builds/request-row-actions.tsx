import { GlassBoardButton, GlassOrb } from '../../components/glass';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { Icon } from '../../components/Icon';
import { reviewConversation, type ConversationTarget } from './review-conversation-target';
import type { ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';
import { workerReviewKey } from './review-row-key';

export function RequestChatButton({
  onClick,
  disabled,
  iconOnly,
}: {
  onClick(): void;
  disabled?: boolean;
  iconOnly?: boolean;
}) {
  const icon = <ReviewGlyph name="chat" />;
  if (iconOnly)
    return (
      <GlassOrb size="sm" aria-label="Show in chat" disabled={disabled} onClick={onClick}>
        {icon}
      </GlassOrb>
    );
  return (
    <div className="review-request-bar">
      <GlassBoardButton className="btn sm" disabled={disabled} onClick={onClick}>
        {icon}
        Show in chat
      </GlassBoardButton>
    </div>
  );
}

export function requestRowActions({
  inline,
  allGames,
  command,
  current,
  busy,
  onClose,
  setConversation,
}: {
  inline?: boolean;
  allGames?: boolean;
  command?: ReviewCommand;
  current?: WorkerReview;
  busy: boolean;
  onClose(): void;
  setConversation(value: ConversationTarget): void;
}) {
  const showConversation = () => {
    if (command?.ticket) {
      setConversation({
        ...('source' in command ? { source: 'core' as const, daemon: command.daemon } : { gameId: command.game_id }),
        ticket: command.ticket,
        title: command.title,
        reviewKey: `command:${command.command_id}:${command.decision_id}:${command.version}`,
      });
    } else if (current) {
      setConversation({
        ...reviewConversation(current),
        reviewKey: workerReviewKey(current),
      });
    }
  };
  const canJump = Boolean(command?.ticket || current);
  const actions = inline ? (
    <>
      {!allGames && canJump && <RequestChatButton iconOnly disabled={busy} onClick={showConversation} />}
      <GlassOrb size="sm" aria-label="Collapse" disabled={busy} onClick={onClose}>
        <Icon name="caretUp" />
      </GlassOrb>
    </>
  ) : undefined;
  const jumpBar =
    inline && allGames && canJump ? <RequestChatButton disabled={busy} onClick={showConversation} /> : null;
  return { actions, jumpBar };
}
