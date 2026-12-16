import { JobPlan } from '@ogm/contracts';
import { z } from 'zod';

export const WorkProposal = z
  .object({
    kind: z.enum(['feature', 'repair']),
    complexity: z.number().int().min(1).max(5),
    plan: JobPlan,
  })
  .strict();

export const ConversationAnswer = z
  .object({
    reply: z.string().trim().min(1).max(32_000),
    proposal: WorkProposal.optional(),
  })
  .strict();

export type GameConversationScope = { kind: 'edit'; branch: string } | { kind: 'play'; releaseId: string };

// Implementations must use a ticketless, budget-fenced transport. Use turnId as the idempotency key and order turns
// per threadKey. Don't use Aiur's current plain or private-held starts: both file a backing issue.
export interface GameConversationAdapter {
  answer(input: {
    threadKey: string;
    turnId: string;
    gameId: string;
    scope: GameConversationScope;
    message: string;
    sentAt: string;
    signal: AbortSignal;
  }): Promise<z.output<typeof ConversationAnswer>>;
}
