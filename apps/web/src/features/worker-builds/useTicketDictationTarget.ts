import { useMemo } from 'react';
import type { VoiceTarget } from '@ogm/contracts';
import type { ConversationTarget } from './review-conversation-target';

/** Two-way voice with this ticket (#2275): the composer's voice switch talks about it and sends what is agreed. */
export function useTicketDictationTarget(ticket: ConversationTarget, creatorId: string | undefined) {
  const gameId = 'source' in ticket ? 'core' : ticket.gameId;
  const daemon = 'source' in ticket ? ticket.daemon : undefined;
  return useMemo<VoiceTarget | undefined>(
    () =>
      creatorId
        ? {
            kind: 'ticket',
            game_id: gameId,
            ticket: ticket.ticket,
            ...(daemon ? { daemon } : {}),
            creator_id: creatorId,
          }
        : undefined,
    [creatorId, daemon, gameId, ticket.ticket],
  );
}
