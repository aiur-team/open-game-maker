import type { ConversationTarget } from './TicketConversation';

/**
 * Deep link to a ticket's Conversation (#2275): `/all/activity?ticket=<source>%23<n>`, where the source is a game id,
 * `core` or `core:pc`. A link typed as `?ticket=<source>#<n>` puts the number in the hash; that works too.
 */
export function parseTicketLink(value: string | null, hash: string): { source: string; ticket: string } | undefined {
  if (!value) return undefined;
  const split = value.lastIndexOf('#');
  const source = split < 0 ? value : value.slice(0, split);
  const ticket = split < 0 ? hash.replace(/^#/, '') : value.slice(split + 1);
  if (!source || !/^\d+$/.test(ticket)) return undefined;
  return { source, ticket };
}

export const ticketLinkPath = (source: string, ticket: string) =>
  `/all/activity?ticket=${encodeURIComponent(`${source}#${ticket}`)}`;

export function ticketLinkTarget(link: { source: string; ticket: string }, title: string): ConversationTarget {
  if (link.source === 'core') return { source: 'core', ticket: link.ticket, title };
  if (link.source === 'core:pc') return { source: 'core', daemon: 'pc', ticket: link.ticket, title };
  return { gameId: link.source, ticket: link.ticket, title };
}
