import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { and, gt, isNull, ne } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { qaEmails } from '../auth/qa-accounts.js';

export async function emailsFor(deps: AppDeps, userIds: string[]): Promise<Map<string, string | null>> {
  const directory = deps.registry.userDirectory;
  if (!directory) throw new HttpError(503, 'user_directory_unavailable');
  const emails = await Promise.all(userIds.map(async (id) => [id, await directory.emailForUser(id)] as const));
  return new Map(emails);
}

// Whose mail an admin may read in Admin > Mail, decided by address (`mail_outbox` names no account):
// - their own;
// - every allow-list account that is not an admin (another admin's sign-in links are that admin's account);
// - a pending invitation's address, only while no account owns it and it is not a listed admin, so inviting someone
//   else's address never exposes their sign-in links.
export async function mailRecipients(deps: AppDeps, actor: Actor, now = new Date()): Promise<string[]> {
  const directory = deps.registry.userDirectory;
  if (!directory) throw new HttpError(503, 'user_directory_unavailable');
  const emails = [await directory.emailForUser(actor.userId)];
  const listed = deps.db
    .select({ email: schema.allowedUsers.email, role: schema.allowedUsers.role })
    .from(schema.allowedUsers)
    .all();
  const admins = new Set(listed.filter(({ role }) => role === 'admin').map(({ email }) => email));
  for (const { email } of listed) if (!admins.has(email)) emails.push(email);
  const pending = deps.db
    .select({ email: schema.invitations.email })
    .from(schema.invitations)
    .where(
      and(
        isNull(schema.invitations.acceptedAt),
        isNull(schema.invitations.revokedAt),
        gt(schema.invitations.expiresAt, now.toISOString()),
        ne(schema.invitations.email, ''),
      ),
    )
    .all();
  for (const { email } of pending) {
    if (!admins.has(email.toLowerCase()) && (await directory.userIdForEmail(email)) === null) emails.push(email);
  }
  const own = emails[0]?.toLowerCase();
  const qa = qaEmails(deps.db);
  const all = emails.filter((email): email is string => Boolean(email)).map((email) => email.toLowerCase());
  return [...new Set(all.filter((email) => email === own || !qa.has(email)))];
}
