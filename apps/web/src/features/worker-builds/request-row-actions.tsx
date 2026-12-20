import { GlassButton, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { reviewConversation, type ConversationTarget } from './review-conversation-target';
import type { ReviewCommand } from './review-command';
import type { WorkerReview } from './useWorkerReviews';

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
        reviewKey:
          current.kind === 'standalone-preview' ? `preview:${current.preview.buildId}` : `round:${current.round.id}`,
      });
    }
  };
  const canJump = Boolean(command?.ticket || current);
  const actions = inline ? (
    <>
      {!allGames && canJump && (
        <GlassOrb size="sm" aria-label="Show in chat" disabled={busy} onClick={showConversation}>
          <Icon name="chat" />
        </GlassOrb>
      )}
      <GlassOrb size="sm" aria-label="Collapse" disabled={busy} onClick={onClose}>
        <Icon name="caretUp" />
      </GlassOrb>
    </>
  ) : undefined;
  const jumpBar =
    inline && allGames && canJump ? (
      <div className="review-request-bar">
        <GlassButton size="sm" disabled={busy} onClick={showConversation}>
          <Icon name="chat" />
          Show in chat
        </GlassButton>
      </div>
    ) : null;
  return { actions, jumpBar };
}
