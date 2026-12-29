import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, eq, gt, gte, sql } from 'drizzle-orm';

// An authenticated sign-in records proof for the lifetime of that specific session.
export const AGENT_PROOF_PATHS = new Set([
  '/magic-link/verify',
  '/sign-in/email-otp',
  '/passkey/verify-authentication',
]);

const proofPrefix = 'ogm-agent-session:';
const identifier = (sessionId: string) => `${proofPrefix}${sessionId}`;

export function recordAgentProof(db: Db, sessionId: string, userId: string, now = new Date()): void {
  const session = db
    .select({ expiresAt: schema.session.expiresAt })
    .from(schema.session)
    .where(and(eq(schema.session.id, sessionId), eq(schema.session.userId, userId), gt(schema.session.expiresAt, now)))
    .get();
  if (!session) return;
  if (hasAgentProof(db, sessionId, userId, now)) {
    renewAgentProof(db, sessionId, userId, session.expiresAt);
    // A new check of who the user is starts the time again that `provedRecently` measures; a session renewal does not.
    db.update(schema.verification)
      .set({ createdAt: now })
      .where(and(eq(schema.verification.identifier, identifier(sessionId)), eq(schema.verification.value, userId)))
      .run();
    return;
  }
  db.insert(schema.verification)
    .values({
      id: randomUUID(),
      identifier: identifier(sessionId),
      value: userId,
      createdAt: now,
      updatedAt: now,
      expiresAt: session.expiresAt,
    })
    .run();
}

/** Complete a credential check against the original live session and discard the never-delivered sign-in session. */
export function confirmAgentProof(db: Db, originalId: string, temporaryId: string, userId: string): boolean {
  if (originalId === temporaryId) return false;
  return db.transaction(() => {
    db.delete(schema.session)
      .where(and(eq(schema.session.id, temporaryId), eq(schema.session.userId, userId)))
      .run();
    recordAgentProof(db, originalId, userId);
    return hasAgentProof(db, originalId, userId);
  });
}

// Better Auth purges expired verification rows, so keep the marker's cleanup time aligned with each session renewal.
// The update never creates a proof for an unproven session.
export function renewAgentProof(db: Db, sessionId: string, userId: string, expiresAt: Date): void {
  db.update(schema.verification)
    .set({ expiresAt, updatedAt: new Date() })
    .where(and(eq(schema.verification.identifier, identifier(sessionId)), eq(schema.verification.value, userId)))
    .run();
}

// Sessions created before this change can still hold a proof with the old 24-hour cleanup time.
// Align those surviving rows at startup before Better Auth can delete them during another sign-in.
export function alignAgentProofs(db: Db): void {
  const offset = proofPrefix.length + 1;
  db.run(sql`UPDATE verification
    SET expires_at = (SELECT expires_at FROM session WHERE id = substr(verification.identifier, ${offset})
      AND user_id = verification.value)
    WHERE identifier GLOB ${`${proofPrefix}*`}
      AND EXISTS (SELECT 1 FROM session WHERE id = substr(verification.identifier, ${offset})
        AND user_id = verification.value AND expires_at > ${Date.now()}
        AND expires_at <> verification.expires_at)`);
}

/** Whether the user proved who they are on this session within the last `withinMs`. */
export const provedRecently = (db: Db, sessionId: string, userId: string, withinMs: number, now = new Date()) =>
  hasAgentProof(db, sessionId, userId, now, new Date(now.getTime() - withinMs));

export function hasAgentProof(
  db: Db,
  sessionId: string,
  userId: string,
  now = new Date(),
  since = new Date(0),
): boolean {
  return !!db
    .select({ id: schema.verification.id })
    .from(schema.verification)
    .innerJoin(schema.session, and(eq(schema.session.id, sessionId), eq(schema.session.userId, userId)))
    .where(
      and(
        eq(schema.verification.identifier, identifier(sessionId)),
        eq(schema.verification.value, userId),
        gt(schema.session.expiresAt, now),
        gte(schema.verification.createdAt, since),
      ),
    )
    .get();
}
