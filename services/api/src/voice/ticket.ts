import { createHash } from 'node:crypto';

import type { AiurClient } from '@ogm/aiur-client';
import type { VoiceTarget } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { getChatRow, insertChatRow, markMirror } from '../build-chat/store.js';
import { coreChatKey, coreDaemon } from '../commands/core.js';
import { coreTicketFilter } from '../commands/core-scope.js';
import { ticketReplies } from '../worker-progress/ticket-replies.js';
import { gameTicketChat } from '../worker-progress/routes.js';

export type TicketVoiceTarget = Extract<VoiceTarget, { kind: 'ticket' }>;

// The ticket's worker and the key its Conversation stores sent messages under, checked as the Conversation checks them.
export async function ticketChannel(
  deps: AppDeps,
  target: TicketVoiceTarget,
): Promise<{ client: AiurClient; key: string }> {
  if (target.game_id === 'core') {
    const daemon = target.daemon ?? 'core';
    const found = coreDaemon(deps, daemon);
    if (!found?.repo || !(await coreTicketFilter(deps, found.repo, true))(target.ticket))
      throw new Error('voice ticket target is unavailable');
    return { client: found.client, key: coreChatKey(daemon, found.repo, target.ticket) };
  }
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, target.game_id)).get();
  if (!game) throw new Error('voice ticket target is unavailable');
  const { key } = await gameTicketChat(deps, game, target.ticket);
  return { client: await deps.aiurClientForGame(game.id), key };
}

// A confirmed spoken instruction goes to the ticket's worker as a Conversation message, so it shows there as sent.
export async function deliverTicketInstruction(
  deps: AppDeps,
  target: TicketVoiceTarget,
  text: string,
  idempotencyKey: string,
): Promise<'delivered'> {
  const { client, key } = await ticketChannel(deps, target);
  const digest = createHash('sha256').update(`${key}:${idempotencyKey}`).digest('hex');
  const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const existing = getChatRow(deps.sqlite, id);
  if (existing?.mirrorState === 'sent') return 'delivered';
  if (!existing)
    insertChatRow(deps.sqlite, { id, jobId: key, actor: 'creator', kind: 'text', text, mirrorState: 'pending' });
  const receipt = await client.message(target.ticket, text, id, AbortSignal.timeout(30000));
  if (receipt.warning) throw new Error('ticket voice instruction unconfirmed');
  markMirror(deps.sqlite, id, 'sent');
  return 'delivered';
}

// What the voice agent knows about the ticket: its worker's state and latest replies.
export async function ticketSession(
  deps: AppDeps,
  target: TicketVoiceTarget,
): Promise<{ state?: string; replies: string[] }> {
  const { client } = await ticketChannel(deps, target);
  const [issue, transcript] = await Promise.allSettled([
    Promise.resolve().then(() => client.issue(target.ticket)),
    client.ticketTranscript(target.ticket),
  ]);
  return {
    ...(issue.status === 'fulfilled' ? { state: issue.value.status } : {}),
    replies:
      transcript.status === 'fulfilled'
        ? ticketReplies(transcript.value.events)
            .slice(-5)
            .map(({ text }) => text)
        : [],
  };
}
