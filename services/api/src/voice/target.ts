import type { VoiceTarget } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

export function targetKey(target: VoiceTarget): string {
  switch (target.kind) {
    case 'executor':
      return `executor:${target.creator_id}`;
    case 'ticket':
      return `ticket:${target.game_id}${target.daemon ? `:${target.daemon}` : ''}:${target.ticket}`;
    case 'scope':
      return `scope:${target.session_id}`;
    case 'build':
      return `build:${target.job_id}`;
    case 'questions':
      return `questions:${target.game_id}:${target.creator_id}`;
    case 'edit':
    case 'game_conversation':
      return `${target.kind}:${target.game_id}:${target.creator_id}:${target.session_id}`;
  }
}

export const editAdmissionKey = (target: Extract<VoiceTarget, { kind: 'edit' }>) =>
  `voice-edit:${target.game_id}:${target.session_id}`;

export function jobFor(db: Db, target: VoiceTarget) {
  // A question session belongs to the game, not to one build.
  if (
    target.kind === 'questions' ||
    target.kind === 'ticket' ||
    target.kind === 'executor' ||
    target.kind === 'game_conversation'
  )
    return undefined;
  if (target.kind === 'build') return db.select().from(schema.jobs).where(eq(schema.jobs.id, target.job_id)).get();
  if (target.kind === 'edit')
    return db
      .select()
      .from(schema.jobs)
      .where(
        and(
          target.job_id ? undefined : eq(schema.jobs.creatorId, target.creator_id),
          eq(schema.jobs.gameId, target.game_id),
          target.job_id ? eq(schema.jobs.id, target.job_id) : eq(schema.jobs.idempotencyKey, editAdmissionKey(target)),
        ),
      )
      .get();

  const session = db
    .select()
    .from(schema.scopeSessions)
    .where(
      and(
        eq(schema.scopeSessions.id, target.session_id),
        eq(schema.scopeSessions.gameId, target.game_id),
        eq(schema.scopeSessions.creatorId, target.creator_id),
      ),
    )
    .get();
  return session ? db.select().from(schema.jobs).where(eq(schema.jobs.id, session.jobId)).get() : undefined;
}
