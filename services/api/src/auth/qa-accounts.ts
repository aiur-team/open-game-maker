import { eq, like, inArray, or, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { normalizeEmail } from './access.js';

// Three QA accounts exist, one per account type (#2953). No code path makes any other.
export const QA_ACCOUNT_ROLES = ['admin', 'maker', 'player'] as const;
export type QaAccountRole = (typeof QA_ACCOUNT_ROLES)[number];

// A QA session ends this long after it was minted, however much it is used.
export const QA_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export const qaAccountEmail = (role: QaAccountRole, appOrigin: string) =>
  `qa-health-${role}@${new URL(appOrigin).hostname}`;

// `allowed_users.added_by` as QA code writes it, including the retired invite check's `<admin>:qa:<run>`.
export const isQaAddedBy = (addedBy: string) => addedBy === 'qa' || addedBy === 'qa-health' || addedBy.includes(':qa:');

/** Every QA account's address. They never appear in another account's lists. */
export function qaEmails(db: Db): Set<string> {
  const listed = db
    .select({ email: schema.allowedUsers.email })
    .from(schema.allowedUsers)
    .where(or(inArray(schema.allowedUsers.addedBy, ['qa', 'qa-health']), like(schema.allowedUsers.addedBy, '%:qa:%')))
    .all();
  const marked = db.select({ email: schema.qaUsers.email }).from(schema.qaUsers).all();
  return new Set([...listed, ...marked].map((row) => row.email));
}

export const isQaEmail = (db: Db, email: string) => qaEmails(db).has(normalizeEmail(email));

export function qaUserIds(db: Db): Set<string> {
  const emails = [...qaEmails(db)];
  if (emails.length === 0) return new Set();
  const users = db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(inArray(sql`lower(${schema.user.email})`, emails))
    .all();
  return new Set(users.map((user) => user.id));
}

export function isQaUser(db: Db, userId: string): boolean {
  const user = db.select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId)).get();
  return user !== undefined && isQaEmail(db, user.email);
}

/** A QA account looks at people but never adds, changes or invites one (#2953). */
export function refuseQaActor(db: Db, userId: string): void {
  if (isQaUser(db, userId)) throw new HttpError(403, 'qa_read_only');
}

/** Invitations a people list may show: none sent by or to a QA account. */
export function withoutQaInvitations<T extends { email: string; inviterId: string }>(db: Db, rows: T[]): T[] {
  const emails = qaEmails(db);
  const ids = qaUserIds(db);
  return rows.filter((row) => !emails.has(normalizeEmail(row.email)) && !ids.has(row.inviterId));
}
