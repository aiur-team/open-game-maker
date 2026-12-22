import { JobPlan, type BuildChatMessage, type JobState } from '@ogm/contracts';
import { z } from 'zod';

import type { EditorView } from './creator-edit.js';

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
    /** The person asked to stop the work this chat started ("stop", "never mind"). */
    stop: z.boolean().optional(),
  })
  .strict();

/** An image the person attached to the message: the model sees it with the words. */
export type TurnImage = { name: string; mime: string; bytes: Uint8Array };

export type GameConversationScope = { kind: 'edit'; branch: string } | { kind: 'play'; releaseId: string };

/** The finished task's own recorded outcome and conversation. */
export type TaskFacts = {
  title: string;
  summary: string;
  state: JobState;
  failureReasons: string[];
  status?: string;
  history: { actor: BuildChatMessage['actor']; text: string }[];
};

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
    /** The thread's last answered turns before this one, oldest first. */
    recent: { message: string; reply: string }[];
    task?: TaskFacts;
    view?: EditorView;
    images?: TurnImage[];
    /** The title of the work this chat started that is still going, if any: what "stop" would stop. */
    running?: string;
    signal: AbortSignal;
  }): Promise<z.output<typeof ConversationAnswer>>;
}
