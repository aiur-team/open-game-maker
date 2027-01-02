import { Hono } from 'hono';
import { z } from 'zod';
import { and, eq, gt, ne } from 'drizzle-orm';

import { schema } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { isCommandOwner } from '../commands/owner.js';
import { parseBody } from '../app/validate.js';

export const prefix = '/api/v1';

const displayNameBody = z.object({ name: z.string().trim().min(1).max(40) }).strict();

const routes = new Hono<ApiBindings>()
  .patch('/me/name', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const { name } = await parseBody(c, displayNameBody);
    const account = c
      .get('deps')
      .db.select({ email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.id, principal.userId))
      .get();
    if (!account) throw new HttpError(404, 'user_not_found');
    if (name.toLowerCase() === account.email.trim().toLowerCase()) throw new HttpError(400, 'name_matches_email');
    const result = c
      .get('deps')
      .db.update(schema.user)
      .set({ name, nameSetupRequired: false, updatedAt: new Date() })
      .where(eq(schema.user.id, principal.userId))
      .run();
    if (!result.changes) throw new HttpError(404, 'user_not_found');
    return c.json({ name });
  })
  /** How many other devices this account is signed in on. Better Auth's own list refuses a sign-in older than a day. */
  .get('/me/sign-ins', (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const sessionId = c.get('sessionId');
    if (!sessionId) throw new HttpError(403, 'session_required');
    const { session } = schema;
    const others = c
      .get('deps')
      .db.select({ id: session.id })
      .from(session)
      .where(and(eq(session.userId, principal.userId), ne(session.id, sessionId), gt(session.expiresAt, new Date())))
      .all();
    return c.json({ userId: principal.userId, sessionId, others: others.length });
  })
  .get('/me', async (c) => {
    c.header('Cache-Control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const directory = c.get('deps').registry.userDirectory;
    if (!directory) throw new HttpError(503, 'user_directory_unavailable');
    const email = await directory.emailForUser(principal.userId);
    if (!email) throw new HttpError(503, 'user_directory_unavailable');
    const account = c
      .get('deps')
      .db.select({ name: schema.user.name, nameSetupRequired: schema.user.nameSetupRequired })
      .from(schema.user)
      .where(eq(schema.user.id, principal.userId))
      .get();
    return c.json({
      user: { id: principal.userId, email },
      name: account?.name ?? principal.displayName,
      nameSetupRequired: account?.nameSetupRequired ?? false,
      platformRole: principal.platformRole,
      capability: principal.capability,
      requireGameGrants: c.get('deps').config.requireGameGrants === true,
      // The menu reads Commands only when the API would allow it, so other members never poll into a 403.
      commandOwner: isCommandOwner(c.get('deps'), principal),
    });
  });

export default routes;
