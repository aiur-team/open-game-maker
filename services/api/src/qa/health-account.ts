import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { schema, type Db } from '@ogm/db';
import { HttpError } from '../app/errors.js';
import { normalizeEmail } from '../auth/access.js';
import type { Auth } from '../auth/auth.js';
import { mintQaSession } from './account.js';

type HealthRole = 'qa' | 'player' | 'maker' | 'admin';

// The allow-list role each health account holds: the QA owner is a player with the QA marker; the others hold their
// own account type (Kevin 2026-12-09: player, maker, admin; no families).
const ALLOWED_ROLE = { qa: 'player', player: 'player', maker: 'maker', admin: 'admin' } as const;

// Dedicated health accounts are never borrowed from existing users. The marker also makes retries safe.
export async function healthSession(
  db: Db,
  auth: Auth,
  input: { email: string; role: HealthRole; maintainers: ReadonlySet<string> },
) {
  const email = normalizeEmail(input.email);
  if (input.maintainers.has(email)) throw new HttpError(409, 'qa_email_in_use');
  const allowedRole = ALLOWED_ROLE[input.role];
  const key = `qa-health-account:${email}`;
  const saved = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, key)).get();
  if (saved) {
    const state = JSON.parse(saved.value) as { userId: string; role: string };
    if (state.role !== input.role) throw new HttpError(409, 'qa_account_mismatch');
    const user = db
      .select()
      .from(schema.user)
      .where(and(eq(schema.user.id, state.userId), eq(schema.user.email, email)))
      .get();
    const allowed = db.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, email)).get();
    const marker = db.select().from(schema.qaUsers).where(eq(schema.qaUsers.email, email)).get();
    if (!user || allowed?.role !== allowedRole || Boolean(marker) !== (input.role === 'qa'))
      throw new HttpError(409, 'qa_account_mismatch');
    return { email, ...(await mintQaSession(auth, user.id)) };
  }
  if (
    db.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, email)).get() ||
    db
      .select()
      .from(schema.user)
      .where(sql`lower(${schema.user.email}) = ${email}`)
      .get()
  )
    throw new HttpError(409, 'qa_email_in_use');
  const userId = `u_${randomUUID()}`;
  db.transaction((tx) => {
    if (
      tx
        .select()
        .from(schema.user)
        .where(sql`lower(${schema.user.email}) = ${email}`)
        .get()
    )
      throw new HttpError(409, 'qa_email_in_use');
    tx.insert(schema.allowedUsers)
      .values({ email, role: allowedRole, addedBy: 'qa-health', addedAt: new Date().toISOString() })
      .run();
    if (input.role === 'qa') tx.insert(schema.qaUsers).values({ email }).run();
    const now = new Date();
    tx.insert(schema.user)
      .values({ id: userId, email, name: 'Health QA', emailVerified: true, createdAt: now, updatedAt: now })
      .run();
    tx.insert(schema.appMeta)
      .values({ key, value: JSON.stringify({ userId, role: input.role }) })
      .run();
  });
  return { email, ...(await mintQaSession(auth, userId)) };
}
