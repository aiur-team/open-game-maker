import type { ReviewCommand } from './review-command';

export type ConversationTarget = (
  { gameId: string; ticket: string; title: string } | { source: 'core'; daemon?: 'pc'; ticket: string; title: string }
) & { decisionChoice?: string };

export function commandConversation(command: ReviewCommand, decisionChoice?: string): ConversationTarget | undefined {
  if (!command.ticket) return undefined;
  return 'source' in command
    ? { source: 'core', daemon: command.daemon, ticket: command.ticket, title: command.title, decisionChoice }
    : { gameId: command.game_id, ticket: command.ticket, title: command.title, decisionChoice };
}
