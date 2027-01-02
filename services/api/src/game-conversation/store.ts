import { createHash, randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import {
  EditorContext,
  type ChangedThings,
  type ChangedValue,
  type ChatAttachment,
  type OfferedShow,
  type OfferedStep,
  type OfferedThingStep,
} from '@ogm/contracts';
import type { z } from 'zod';

import type { ConversationAnswer, WorkProposal } from './adapter.js';

const turns = schema.gameConversationTurns;
const changes = schema.gameConversationChanges;
export type Turn = typeof turns.$inferSelect;
export type Thread = Pick<Turn, 'gameId' | 'userId' | 'scope'>;

function inThread(thread: Thread) {
  return and(eq(turns.gameId, thread.gameId), eq(turns.userId, thread.userId), eq(turns.scope, thread.scope));
}

export function threadKey(thread: Thread): string {
  return createHash('sha256')
    .update(JSON.stringify([thread.gameId, thread.userId, thread.scope]))
    .digest('hex');
}

/** A repeat finds the turn as it was first sent, with the context it had then. */
export function beginTurn(db: Db, thread: Thread, requestId: string, message: string, context?: EditorContext): Turn {
  const contextJson = context && JSON.stringify(context);
  db.insert(turns)
    .values({ ...thread, id: randomUUID(), requestId, message, contextJson, sentAt: new Date().toISOString() })
    .onConflictDoNothing({ target: [turns.gameId, turns.userId, turns.scope, turns.requestId] })
    .run();
  return db
    .select()
    .from(turns)
    .where(and(inThread(thread), eq(turns.requestId, requestId)))
    .get()!;
}

export const turnContext = ({ contextJson }: Turn): EditorContext | undefined =>
  contextJson === null ? undefined : EditorContext.parse(JSON.parse(contextJson));

export function readTurn(db: Db, thread: Thread, id: string): Turn | undefined {
  return db
    .select()
    .from(turns)
    .where(and(inThread(thread), eq(turns.id, id)))
    .get();
}

export function history(db: Db, thread: Thread, after: number) {
  return db
    .select({ cursor: changes.seq, turn: turns })
    .from(changes)
    .innerJoin(turns, eq(changes.turnId, turns.id))
    .where(and(inThread(thread), gt(changes.seq, after)))
    .orderBy(asc(changes.seq))
    .limit(50)
    .all();
}

export function saveAnswer(
  db: Db,
  thread: Thread,
  id: string,
  answer: z.output<typeof ConversationAnswer>,
  canStartWork: boolean,
  { change, show }: { change?: (OfferedStep | OfferedThingStep)[]; show?: OfferedShow[] } = {},
): Turn {
  db.update(turns)
    .set({
      reply: answer.reply,
      repliedAt: new Date().toISOString(),
      proposalJson: answer.proposal && canStartWork ? JSON.stringify(answer.proposal) : null,
      changeJson: change ? JSON.stringify(change) : null,
      showJson: show ? JSON.stringify(show) : null,
    })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.reply)))
    .run();
  return readTurn(db, thread, id)!;
}

/** The thread's answered turns before `beforeSeq`, oldest first: the model's memory of the conversation. */
export function recentTurns(db: Db, thread: Thread, beforeSeq: number, limit: number) {
  return db
    .select({ message: turns.message, reply: turns.reply })
    .from(turns)
    .where(and(inThread(thread), lt(turns.seq, beforeSeq), isNotNull(turns.reply)))
    .orderBy(desc(turns.seq))
    .limit(limit)
    .all()
    .reverse() as { message: string; reply: string }[];
}

/**
 * The daily turn cap: when a user (in any game) sent the turn that has to age out before another one fits, or nothing
 * while there is room. A turn counts once claimed, so turns still in flight and turns whose answer failed count too.
 */
export function capReachedBy(db: Db, userId: string, since: string, exceptId: string, cap: number): string | undefined {
  return db
    .select({ sentAt: turns.sentAt })
    .from(turns)
    .where(
      and(eq(turns.userId, userId), gte(turns.sentAt, since), isNotNull(turns.answerClaim), ne(turns.id, exceptId)),
    )
    .orderBy(desc(turns.sentAt))
    .limit(1)
    .offset(cap - 1)
    .get()?.sentAt;
}

/** This API process; a claim from another generation belongs to a process that has since restarted. */
export const GENERATION = randomUUID();

function foreignClaimIsFresh(claim: string | null, staleMs: number, now: number): boolean {
  const [owner, at] = claim?.split(' ') ?? [];
  return Boolean(owner && owner !== GENERATION && now - Date.parse(at ?? '') < staleMs);
}

/** Answers and unresolved proposals still in progress, even when the history cursor has no row changes. */
export function answeringTurnIds(
  db: Db,
  thread: Thread,
  staleMs: number,
  local: ReadonlyMap<string, unknown> | undefined,
): string[] {
  const now = Date.now();
  return db
    .select({ id: turns.id, claim: turns.answerClaim })
    .from(turns)
    .where(
      and(
        inThread(thread),
        isNotNull(turns.answerClaim),
        or(isNull(turns.reply), and(isNotNull(turns.proposalJson), isNull(turns.jobId), isNull(turns.admissionError))),
      ),
    )
    .all()
    .filter(({ id, claim }) => local?.has(id) || foreignClaimIsFresh(claim, staleMs, now))
    .map(({ id }) => id);
}

/**
 * Reserves the turn's answer for this process before any model call. A fresh claim held by another generation refuses
 * (its answer may still be spending); this process's own claim passes, since its in-memory adapter shares one answer
 * per turn id; a claim older than `staleMs` is taken over.
 */
export function claimAnswer(db: Db, thread: Thread, id: string, staleMs: number, now = new Date()): boolean {
  const turn = readTurn(db, thread, id);
  if (!turn || turn.reply !== null) return false;
  if (foreignClaimIsFresh(turn.answerClaim, staleMs, now.getTime())) return false;
  return (
    db
      .update(turns)
      .set({ answerClaim: `${GENERATION} ${now.toISOString()}` })
      .where(
        and(
          eq(turns.id, id),
          isNull(turns.reply),
          turn.answerClaim === null ? isNull(turns.answerClaim) : eq(turns.answerClaim, turn.answerClaim),
        ),
      )
      .run().changes === 1
  );
}

/** Adds a model call's estimated cost to its turn; a retry or fallback adds its own call. */
export function chargeTurn(db: Db, id: string, microUsd: number): void {
  db.update(turns)
    .set({ usageMicroUsd: sql`coalesce(${turns.usageMicroUsd}, 0) + ${Math.max(0, Math.round(microUsd))}` })
    .where(eq(turns.id, id))
    .run();
}

/** What the sending page made of the turn's change. The first report stays. */
export function saveChanged(db: Db, thread: Thread, id: string, changed: (ChangedValue | ChangedThings)[]): Turn {
  db.update(turns)
    .set({ changedJson: JSON.stringify(changed) })
    .where(and(inThread(thread), eq(turns.id, id), isNotNull(turns.changeJson), isNull(turns.changedJson)))
    .run();
  return readTurn(db, thread, id)!;
}

/** Makes a turn that only asked for a change of settings ask for work. One that fitted none has nothing left to change. */
export function saveProposal(db: Db, thread: Thread, id: string, proposal: z.output<typeof WorkProposal>): Turn {
  db.update(turns)
    .set({
      proposalJson: JSON.stringify(proposal),
      changedJson: sql`case when ${turns.changeJson} = '[]' then '[]' else ${turns.changedJson} end`,
    })
    .where(and(inThread(thread), eq(turns.id, id), isNotNull(turns.changeJson), isNull(turns.proposalJson)))
    .run();
  return readTurn(db, thread, id)!;
}

export function saveJob(db: Db, thread: Thread, id: string, jobId: string): Turn {
  db.update(turns)
    .set({ jobId, admissionError: null, admissionResetsAt: null })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.jobId)))
    .run();
  return readTurn(db, thread, id)!;
}

export function saveAdmissionError(
  db: Db,
  thread: Thread,
  id: string,
  admissionError: string | null,
  admissionResetsAt: string | null = null,
) {
  db.update(turns)
    .set({ admissionError, admissionResetsAt })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.jobId)))
    .run();
}

/** Records which chat-started job this turn asked to stop; the first answer's target stays. */
export function saveStop(db: Db, thread: Thread, id: string, jobId: string): Turn {
  db.update(turns)
    .set({ stopJobId: jobId })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.stopJobId)))
    .run();
  return readTurn(db, thread, id)!;
}

/** The thread's newest turn whose job is still in one of `states`: the work "stop" means. */
export function latestRunning(
  db: Db,
  thread: Thread,
  states: readonly (typeof schema.jobs.$inferSelect)['state'][],
): Turn | undefined {
  return db
    .select({ turn: turns })
    .from(turns)
    .innerJoin(schema.jobs, eq(schema.jobs.id, turns.jobId))
    .where(and(inThread(thread), inArray(schema.jobs.state, [...states])))
    .orderBy(desc(turns.seq))
    .limit(1)
    .get()?.turn;
}

export function presentTurn(
  turn: Turn,
  ticket: { state: string; number: number | null; url: string | null } | null = null,
  attachments: ChatAttachment[] = [],
) {
  return {
    seq: turn.seq,
    id: turn.id,
    requestId: turn.requestId,
    message: turn.message,
    sentAt: turn.sentAt,
    reply: turn.reply,
    repliedAt: turn.repliedAt,
    proposal: turn.proposalJson
      ? (JSON.parse(turn.proposalJson) as z.output<typeof ConversationAnswer>['proposal'])
      : null,
    change: turn.changeJson ? (JSON.parse(turn.changeJson) as (OfferedStep | OfferedThingStep)[]) : null,
    changed: turn.changedJson ? (JSON.parse(turn.changedJson) as (ChangedValue | ChangedThings)[]) : null,
    show: turn.showJson ? (JSON.parse(turn.showJson) as OfferedShow[]) : null,
    jobId: turn.jobId,
    admissionError: turn.admissionError,
    admissionResetsAt: turn.admissionResetsAt,
    stopJobId: turn.stopJobId,
    attachments,
    ticket,
  };
}
