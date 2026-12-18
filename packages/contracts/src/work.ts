/** One ticket of app-filed work: the tracker repository (`owner/name`) and its issue number. */
export type WorkRef = { repo: string; issue: number };

/** Aiur V1's three wire states (STATE.md): Open until a worker starts, Active while it works, then Done. */
export const WORK_STATES = ['open', 'in_progress', 'closed'] as const;
export type WorkState = (typeof WORK_STATES)[number];

export type WorkOutcome = 'delivered' | 'cancelled' | 'failed';

/**
 * What the tracker says about one ticket. `held` and `blocked` are derived badges that can sit on any live state,
 * never states of their own; `outcome` is set only when `state` is `closed`.
 */
export type WorkFacts = {
  state: WorkState;
  held: boolean;
  blocked: boolean;
  outcome?: WorkOutcome;
  pr?: { number: number; merged: boolean };
  updatedAt: string;
};

/** Event kinds in the append-only `work_events` history, named after their V1 counterparts. */
export const WORK_EVENT_KINDS = [
  'ticket.filed',
  'ticket.queued',
  'ticket.started',
  'ticket.closed',
  'ticket.cancel_requested',
  'message.posted',
] as const;
export type WorkEventKind = (typeof WORK_EVENT_KINDS)[number];

/**
 * The one seam between OGM and whatever runs agent workers. The MVP implementation is the GitHub label queue that
 * the NUC fleet tick launches from; aiur V1 replaces it behind this same interface. Every write is idempotent: a
 * repeated call with the same `key` (or the same ref) creates nothing new.
 *
 * V1 counterparts, for the later swap:
 * - `file`    → Ticket Handling: create the tracker ticket (BO-07 reads it back by immutable ID).
 * - `start`   → Agent Runner: admit the ticket for launch; it stays Open until a confirmed launch makes it Active.
 * - `message` → Message Delivery: an operator message the worker reads on its next turn.
 * - `cancel`  → Ticket Handling: authorized cancellation closes the ticket from either live state.
 * - `read`    → Ticket Handling: the lifecycle read (wire state, derived blocked/held, closure outcome, PR).
 */
export interface WorkRunner {
  file(input: { repo: string; title: string; body: string; labels: string[]; key: string }): Promise<WorkRef>;
  start(ref: WorkRef): Promise<void>;
  message(ref: WorkRef, text: string, key: string): Promise<void>;
  cancel(ref: WorkRef, reason: string): Promise<void>;
  read(ref: WorkRef): Promise<WorkFacts>;
}
