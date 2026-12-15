import type { Context } from 'hono';
import { and, eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { ApiBindings } from '../app/types.js';
import { authContextFor } from '../auth/routes.js';

/** Recheck the session that the request middleware authenticated before forwarding bytes. */
export function currentArtifactSession(c: Context<ApiBindings>): boolean {
  const principal = c.get('principal');
  const sessionId = c.get('sessionId');
  if (principal.kind !== 'user') return false;
  const deps = c.get('deps');
  // Some local/test hosts supply their own trusted principal resolver instead of Better Auth.
  if (!authContextFor(deps)) return true;
  if (!sessionId) return false;
  const session = deps.db
    .select({ expiresAt: schema.session.expiresAt })
    .from(schema.session)
    .where(and(eq(schema.session.id, sessionId), eq(schema.session.userId, principal.userId)))
    .get();
  return !!session && session.expiresAt.getTime() > Date.now();
}
