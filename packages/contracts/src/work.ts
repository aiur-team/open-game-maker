/** One ticket of app-filed work: the tracker repository (`owner/name`) and its issue number. */
export type WorkRef = { repo: string; issue: number };

/** Aiur V1's three wire states (STATE.md): Open until a worker starts, Active while it works, then Done. */
export const WORK_STATES = ['open', 'in_progress', 'closed'] as const;
export type WorkState = (typeof WORK_STATES)[number];

export type WorkOutcome = 'delivered' | 'cancelled' | 'failed';

/**
 * What the tracker says about one ticket. `held` and `blocked` are derived flags that can sit on any live state,
 * never states of their own, with the labels or blockers behind them in `reasons`. `outcome` is set only when `state`
 * is `closed`; `delivered` means the work's PR merged (or the ticket closed as completed). It is not proof that a
 * playable build is being served: that needs a release published after `pr.mergedAt` (#3432).
 */
export type WorkFacts = {
  state: WorkState;
  held: boolean;
  blocked: boolean;
  reasons: string[];
  outcome?: WorkOutcome;
  pr?: { number: number; merged: boolean; mergedAt?: string };
  /**
   * The commit on the repository's default branch that closed the ticket, by the tracker's own close event, and when it
   * got there. Absent when nothing proves it: `pr` is any pull request that names the ticket, which is no proof.
   */
  landed?: { commit: string; branch: string; at: string };
  /** The ticket's title now; the worker of a bug report shortens it first (#4106). */
  title?: string;
  /**
   * Which opening of the ticket this is, counted as in a receipt: 1 until its first reopening. Absent when the tracker
   * did not say, or said something that does not fit `state`.
   */
  generation?: number;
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
  'message.consumed',
  'progress.reported',
  'progress.failed',
] as const;
export type WorkEventKind = (typeof WORK_EVENT_KINDS)[number];

/**
 * Proof that a keyed write happened (or had already happened): repeating the call with the same key returns the stored
 * receipt and writes nothing. `generation` counts GitHub reopens (1 until the issue is first reopened), so a key from
 * before a reopen never acts on the reopened ticket. `applied` is false when the ticket was in no state to take it
 * (closed, already cancelled, or already taken by the launcher).
 */
export type WorkReceipt = { ref: WorkRef; key: string; generation: number; applied: boolean; at: string };

/**
 * One picture a worker took of its work in progress. `at` is when it was captured and `lane` the part of the request it
 * shows ("Tree clusters"); both come from the worker that took it, never from a file or message time. `id` is stable
 * across reads and worker rounds. `docs/ops/worker-stills.md` says how a worker saves one.
 */
export type WorkStill = { id: string; at: string; lane: string };

/**
 * One plain-words line of what a worker did, read from its run logs: something it said (`message`) or a step it took
 * (`step`: read, changed, tested, sent for review). `id` is stable across reads, so a reader can merge repeated reads.
 * Never raw tool output, secrets, host paths or the worker's prompt: the runner filters before it returns a line.
 */
export type WorkLogEntry = { id: string; at: string; kind: 'message' | 'step'; text: string };

/** The runner's current attempt for a defined workflow stage. A returned gate can invalidate prior work. */
export type WorkStageStatus =
  'pending' | 'ready' | 'running' | 'waiting' | 'completed' | 'returned' | 'superseded' | 'skipped';

export type WorkWorkflowStage = {
  id: string;
  lane: string;
  needs: string[];
  kind: 'work' | 'gate';
  status: WorkStageStatus;
  round: number | null;
  /** The creator-visible shared review card and verdict for this gate's current attempt, never an internal command ID. */
  review?: { id: string; verdict: 'approved' | 'needs_work' | 'kill' | null };
};

/** An authoritative workflow instance, scoped to one tracker issue. ETA is remaining seconds, when available. */
export type WorkWorkflow = {
  ref: WorkRef;
  title: string;
  interpretation: string | null;
  stages: WorkWorkflowStage[];
  etaSeconds?: number | null;
};

/** Shared ticket lifecycle events. The private run log and private message text are separate reads. */
export type WorkTimelineEntry = { at: string; kind: string; label: string | null; quote: string | null };

/**
 * The one seam between OGM and whatever runs agent workers. The MVP implementation is the GitHub label queue that
 * the NUC fleet tick launches from; aiur V1 replaces it behind this same interface. Every write is idempotent: a
 * repeated call with the same `key` creates nothing new. Message text stays in OGM; GitHub only carries an opaque
 * `ogm-msg:<key>` reference that an authorized reader resolves through OGM.
 *
 * V1 counterparts, for the later swap:
 * - `file`    → Ticket Handling: create the tracker ticket (BO-07 reads it back by immutable ID).
 * - `start`   → Agent Runner: admit the ticket for launch; it stays Open until a confirmed launch makes it Active.
 * - `message` → Message Delivery: an operator message the worker reads on its next turn.
 * - `cancel`  → Ticket Handling: authorized cancellation closes the ticket from either live state.
 * - `pause`   → Agent Runner: stop the ticket's worker and keep its work; a `message` starts it again. False when no
 *   worker was running.
 * - `read`    → Ticket Handling: the lifecycle read (wire state, derived blocked/held, closure outcome, PR).
 * - `stills`  → Agent Runner: the pictures workers took of this ticket, newest first, across every run (absent when
 *   unavailable); `stillImage` reads one's bytes by the id `stills` gave it.
 * - `history` → Agent Runner: the worker's run history, oldest first, across every run (absent when unavailable).
 * - `workflow` → Workflows: the selected definition and current attempts (null or absent when unavailable).
 *   Never infer a definition or gate from tracker phase or worker state labels alone.
 * - `timeline` → Ticket Handling: shared lifecycle events, oldest first (absent when unavailable).
 * - `claim`, `claimedBy`, `finish` → Agent Runner: an agent that no launcher started takes a waiting ticket, and closes
 *   it as completed. `who` names it in OGM only. The same agent may repeat either (absent without an event history).
 */
export interface WorkRunner {
  file(input: { repo: string; title: string; body: string; labels: string[]; key: string }): Promise<WorkRef>;
  start(ref: WorkRef, key: string): Promise<WorkReceipt>;
  message(ref: WorkRef, text: string, key: string): Promise<WorkReceipt>;
  cancel(ref: WorkRef, reason: string, key: string): Promise<WorkReceipt>;
  pause?(ref: WorkRef): Promise<boolean>;
  read(ref: WorkRef): Promise<WorkFacts>;
  /** Whether the commit `head` contains `commit`. Throws when the tracker cannot say. */
  contains?(repo: string, commit: string, head: string): Promise<boolean>;
  stills?(ref: WorkRef): Promise<WorkStill[]>;
  stillImage?(ref: WorkRef, id: string): Promise<Uint8Array>;
  history?(ref: WorkRef): Promise<WorkLogEntry[]>;
  workflow?(ref: WorkRef): Promise<WorkWorkflow | null>;
  timeline?(ref: WorkRef): Promise<WorkTimelineEntry[]>;
  claim?(ref: WorkRef, who: string): Promise<'claimed' | 'taken' | 'held' | 'closed'>;
  claimedBy?(ref: WorkRef): Promise<string | undefined>;
  finish?(ref: WorkRef, who: string): Promise<'finished' | 'not_claimed' | 'closed'>;
}

/** On a ticket that an agent from outside has or is meant to take: nothing in the studio queues it while it is there. */
export const EXTERNAL_WORKER_LABEL = 'worker:external';
