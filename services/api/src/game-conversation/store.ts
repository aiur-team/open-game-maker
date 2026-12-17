import { createHash, randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import type { ConversationAnswer } from './adapter.js';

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

export function beginTurn(db: Db, thread: Thread, requestId: string, message: string): Turn {
  db.insert(turns)
    .values({ ...thread, id: randomUUID(), requestId, message, sentAt: new Date().toISOString() })
    .onConflictDoNothing({ target: [turns.gameId, turns.userId, turns.scope, turns.requestId] })
    .run();
  return db
    .select()
    .from(turns)
    .where(and(inThread(thread), eq(turns.requestId, requestId)))
    .get()!;
}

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

export function saveAnswer(db: Db, thread: Thread, id: string, answer: z.output<typeof ConversationAnswer>): Turn {
  db.update(turns)
    .set({
      reply: answer.reply,
      repliedAt: new Date().toISOString(),
      proposalJson: answer.proposal && thread.scope === 'edit:main' ? JSON.stringify(answer.proposal) : null,
    })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.reply)))
    .run();
  return readTurn(db, thread, id)!;
}

export function saveJob(db: Db, thread: Thread, id: string, jobId: string): Turn {
  db.update(turns)
    .set({ jobId, admissionError: null })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.jobId)))
    .run();
  return readTurn(db, thread, id)!;
}

export function saveAdmissionError(db: Db, thread: Thread, id: string, admissionError: string) {
  db.update(turns)
    .set({ admissionError })
    .where(and(inThread(thread), eq(turns.id, id), isNull(turns.jobId)))
    .run();
}

export function presentTurn(
  turn: Turn,
  ticket: { state: string; number: number | null; url: string | null } | null = null,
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
    jobId: turn.jobId,
    admissionError: turn.admissionError,
    ticket,
  };
}
