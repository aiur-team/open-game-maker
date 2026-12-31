import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

/** The owner must be able to edit the game: an allow-list maker or admin who has signed up (core#2272). */
export function mayOwnGames(db: Db, userId: string): boolean {
  const account = db
    .select({ role: schema.allowedUsers.role })
    .from(schema.user)
    .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .where(eq(schema.user.id, userId))
    .get();
  return account !== undefined && account.role !== 'player';
}
