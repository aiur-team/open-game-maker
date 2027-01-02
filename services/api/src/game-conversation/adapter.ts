import { JobPlan, MAX_STUDIO_STEPS, type BuildChatMessage, type EditorContext, type JobState } from '@ogm/contracts';
import { z } from 'zod';

import type { ChatSetting } from './settings-list.js';
import type { ChatPanel } from './panels.js';

export const WorkProposal = z
  .object({
    kind: z.enum(['feature', 'repair']),
    complexity: z.number().int().min(1).max(5),
    plan: JobPlan.omit({ context: true }).extend({ tickets: JobPlan.shape.tickets.max(MAX_STUDIO_STEPS) }),
  })
  .strict();

export const ConversationAnswer = z
  .object({
    reply: z.string().trim().min(1).max(32_000),
    proposal: WorkProposal.optional(),
    /** The person asked to stop the work this chat started ("stop", "never mind"). */
    stop: z.boolean().optional(),
    /** Short (~6-word) summary title for a newly filed bug report. */
    title: z.string().trim().min(1).max(120).optional(),
    /** What the settings on the list should become. `fitChange` reads it: a wrong one must not cost a second call. */
    change: z.unknown().optional(),
    /** What the answer points at in the editor. `fitShow` reads it, for the same reason (#4461). */
    show: z.unknown().optional(),
  })
  .strict();

/** An image the person attached to the message: the model sees it with the words. */
export type TurnImage = { name: string; mime: string; bytes: Uint8Array };

export type GameConversationScope = { kind: 'edit'; branch: string } | { kind: 'play'; releaseId: string };

/** The task's own recorded state, outcome and conversation. */
export type TaskFacts = {
  title: string;
  summary: string;
  state: JobState;
  failureReasons: string[];
  status?: string;
  /** What the worker did last, in plain words. */
  latestSteps?: string[];
  history: { actor: BuildChatMessage['actor']; text: string }[];
};

// Implementations must use a ticketless, budget-fenced transport. Use turnId as the idempotency key and order turns
// per threadKey. Don't use Aiur's current plain or private-held starts: both file a backing issue.
export interface GameConversationAdapter {
  /** This person has the editor's chat open, and may write soon. It is said again while that is so. */
  expect?(userId: string): void;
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
    context?: EditorContext;
    /** The settings the answer may change. Without them every change request is work. */
    settings?: ChatSetting[];
    /** The page can change placed things: the one the person selected, a kind or a tag (#4482). */
    things?: true;
    /** The page can show buttons under the answer that open a setting, a panel or a thing (#4461). */
    panels?: ChatPanel[];
    images?: TurnImage[];
    /** The title of what "stop" would stop, if anything: work this chat started, or the unfinished task it is about. */
    running?: string;
    /** The answer cannot start work: in a task's own chat, a change request is for that task's worker. */
    replyOnly?: boolean;
    /** Opening turn of a bug report: summarize the title (~6 words) and state what is checked first. */
    bugReport?: boolean;
    signal: AbortSignal;
  }): Promise<z.output<typeof ConversationAnswer>>;
}
