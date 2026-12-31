import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

/** Where admins get their alerts: everyone on the allow list as an admin, and the host's maintainers on it. */
export function adminEmails(db: Db, maintainers: ReadonlySet<string> = new Set()): string[] {
  const admins = db
    .select({ email: schema.allowedUsers.email })
    .from(schema.allowedUsers)
    .where(eq(schema.allowedUsers.role, 'admin'))
    .all();
  const allowed = db.select({ email: schema.allowedUsers.email }).from(schema.allowedUsers).all();
  for (const { email } of allowed) {
    if (maintainers.has(email.toLowerCase()) && !admins.some((admin) => admin.email === email)) admins.push({ email });
  }
  return admins.map(({ email }) => email);
}
