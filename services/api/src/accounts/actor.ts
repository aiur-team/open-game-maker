import type { Principal } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq, sql } from 'drizzle-orm';

import type { Actor, Authorization } from '@ogm/policy';

import { HttpError } from '../app/errors.js';

type UserPrincipal = Extract<Principal, { kind: 'user' }>;

export function actorFromPrincipal(principal: UserPrincipal): Actor {
  return {
    userId: principal.userId,
    platformRole: principal.platformRole,
    capability: principal.capability,
  };
}

export function requireAuthorization(result: Authorization): void {
  if (!result.ok) throw new HttpError(403, result.reason);
}

// A signed-up account's allow-list type (core#2272: player, maker or admin; no families); null for anyone else.
export function accountRoleForUser(db: Db, userId: string): 'player' | 'maker' | 'admin' | null {
  const row = db
    .select({ role: schema.allowedUsers.role })
    .from(schema.user)
    .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
    .where(eq(schema.user.id, userId))
    .get();
  return row?.role ?? null;
}
