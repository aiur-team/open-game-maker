import type { GameCommand } from '@ogm/contracts/browser';
import { ReviewDeck } from '../../features/commands-inbox/ReviewDeck';

export function ReviewChoice({
  gameId,
  command,
  creatorId,
  sessionId,
  disabled,
}: {
  gameId: string;
  command: GameCommand;
  creatorId?: string;
  sessionId?: string;
  disabled?: boolean;
}) {
  return (
    <ReviewDeck
      key={JSON.stringify([creatorId, sessionId, gameId, command.decision_id, command.version])}
      gameId={gameId}
      command={command}
      owner={creatorId ? { creatorId, sessionId } : undefined}
      readOnly={disabled}
    />
  );
}
