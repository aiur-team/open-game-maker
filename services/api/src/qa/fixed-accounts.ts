import { createHmac, randomUUID } from 'node:crypto';

import { and, eq, lt, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { normalizeEmail } from '../auth/access.js';
import { recordAgentProof } from '../auth/agent-proof.js';
import type { Auth } from '../auth/auth.js';
import { isQaAddedBy, qaAccountEmail, QA_SESSION_TTL_MS, type QaAccountRole } from '../auth/qa-accounts.js';

type Log = (line: Record<string, unknown>) => void;

// Finds or makes the one fixed account of a type. Any other address, and an address a person already holds, is refused.
export function ensureFixedQaAccount(
  db: Db,
  input: { email: string; role: QaAccountRole; appOrigin: string; maintainers: ReadonlySet<string>; log: Log },
): { userId: string; email: string } {
  const email = normalizeEmail(input.email);
  const refuse = (code: string) => {
    input.log({ event: 'qa-sign-in-refused', level: 'warn', role: input.role, reason: code });
    return new HttpError(409, code);
  };
  if (email !== qaAccountEmail(input.role, input.appOrigin)) throw refuse('qa_email_not_fixed');
  if (input.maintainers.has(email)) throw refuse('qa_email_in_use');
  // The marker grants platform QA access while the underlying allow-list role stays player.
  const { role } = input;
  const qa = role === 'qa';
  const allowListRole = role === 'qa' ? 'player' : role === 'maker-2' ? 'maker' : role;
  return db.transaction((tx) => {
    const allowed = tx.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, email)).get();
    const user = tx
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(sql`lower(${schema.user.email}) = ${email}`)
      .get();
    if (allowed ? !isQaAddedBy(allowed.addedBy) : user !== undefined) throw refuse('qa_email_in_use');
    const marked = tx.select().from(schema.qaUsers).where(eq(schema.qaUsers.email, email)).get();
    if (allowed && (allowed.role !== allowListRole || Boolean(marked) !== qa)) throw refuse('qa_account_mismatch');
    const now = new Date();
    if (!allowed) {
      tx.insert(schema.allowedUsers)
        .values({ email, role: allowListRole, addedBy: 'qa-health', addedAt: now.toISOString() })
        .run();
      if (qa) tx.insert(schema.qaUsers).values({ email }).run();
    }
    if (user) return { userId: user.id, email };
    const userId = `u_${randomUUID()}`;
    tx.insert(schema.user)
      .values({ id: userId, email, name: 'QA', emailVerified: true, createdAt: now, updatedAt: now })
      .run();
    return { userId, email };
  });
}

// A Better Auth session for a QA account and its cookie, signed the way Better Auth signs it, so a headless browser can
// carry it as storage state. The token itself is the secret: callers store it and never print it.
// `agentProof` lets the session use agent routes, which a magic link gave it before QA accounts lost sign-in (#2953).
export async function mintQaSession(db: Db, auth: Auth, userId: string, log: Log, options?: { agentProof: true }) {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId);
  if (!session) throw new HttpError(500, 'qa_session_failed');
  const expiresAt = new Date(Date.now() + QA_SESSION_TTL_MS);
  db.update(schema.session).set({ expiresAt }).where(eq(schema.session.token, session.token)).run();
  db.delete(schema.session)
    .where(and(eq(schema.session.userId, userId), lt(schema.session.expiresAt, new Date())))
    .run();
  if (options?.agentProof) recordAgentProof(db, session.id, userId);
  log({ event: 'qa-sign-in', userId, expiresAt: expiresAt.toISOString() });
  const signature = createHmac('sha256', ctx.secret).update(session.token).digest('base64');
  return {
    cookie: {
      name: ctx.authCookies.sessionToken.name,
      value: encodeURIComponent(`${session.token}.${signature}`),
    },
    expiresAt: expiresAt.toISOString(),
  };
}
