import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';
import { and, eq, gt } from 'drizzle-orm';

// A proof is tied to one Better Auth session and expires independently of the play session.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Sign-ins that prove the mailbox or a passkey.
export const AGENT_PROOF_PATHS = new Set([
  '/magic-link/verify',
  '/sign-in/email-otp',
  '/passkey/verify-authentication',
]);

const identifier = (sessionId: string) => `ogm-agent-session:${sessionId}`;

export function recordAgentProof(db: Db, sessionId: string, userId: string, now = new Date()): void {
  db.insert(schema.verification)
    .values({
      id: randomUUID(),
      identifier: identifier(sessionId),
      value: userId,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + MAX_AGE_MS),
    })
    .run();
}

export function hasAgentProof(db: Db, sessionId: string, userId: string, now = new Date()): boolean {
  return !!db
    .select({ id: schema.verification.id })
    .from(schema.verification)
    .where(
      and(
        eq(schema.verification.identifier, identifier(sessionId)),
        eq(schema.verification.value, userId),
        gt(schema.verification.expiresAt, now),
      ),
    )
    .get();
}
