import { useMemo } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import type { ConversationTarget } from './review-conversation-target';

/** Two-way voice with this ticket (#2275): the composer's voice switch talks about it and sends what is agreed. */
export function useTicketDictationTarget(target: ConversationTarget | undefined, creatorId: string | undefined) {
  const gameId = target && ('source' in target ? 'core' : target.gameId);
  const daemon = target && 'source' in target ? target.daemon : undefined;
  const ticket = target?.ticket;
  return useMemo<VoiceTarget | undefined>(
    () =>
      creatorId && gameId && ticket
        ? {
            kind: 'ticket',
            game_id: gameId,
            ticket,
            ...(daemon ? { daemon } : {}),
            creator_id: creatorId,
          }
        : undefined,
    [creatorId, daemon, gameId, ticket],
  );
}
