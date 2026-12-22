import { Hono } from 'hono';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { and, eq, inArray } from 'drizzle-orm';

import { actorFromPrincipal } from '../accounts/actor.js';
import { withoutQaInvitations } from '../auth/qa-accounts.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { acceptInvitation, createInvitation, invitationResponse } from './invites.js';

export const prefix = '/api/v1';

// Play invitations only: a room invitation comes from POST /rooms/:roomId/invites, which checks the room's host.
const createBody = z.object({ kind: z.literal('play'), email: z.email(), gameId: z.string().min(1) }).strict();

const routes = new Hono<ApiBindings>()
  .post('/invites', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const body = await parseBody(c, createBody);
    const created = await createInvitation(c.get('deps'), actorFromPrincipal(principal), body);
    return c.json({ id: created.id, expiresAt: created.expiresAt }, 201);
  })
  .get('/invites', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const actor = actorFromPrincipal(principal);
    // Each account sees the invitations it sent; an admin sees every one.
    const { db } = c.get('deps');
    const query = db.select().from(schema.invitations);
    const rows =
      actor.platformRole === 'admin'
        ? query.all()
        : query
            .where(
              and(
                eq(schema.invitations.inviterId, actor.userId),
                inArray(
                  schema.invitations.gameId,
                  db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.test, false)),
                ),
              ),
            )
            .all();
    return c.json({ invitations: withoutQaInvitations(c.get('deps').db, rows).map(invitationResponse) });
  })
  .post('/invites/:token/accept', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    return c.json(await acceptInvitation(c.get('deps'), c.req.param('token'), principal.userId));
  })
  .delete('/invites/:id', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const actor = actorFromPrincipal(principal);
    const invitation = c
      .get('deps')
      .db.select()
      .from(schema.invitations)
      .where(eq(schema.invitations.id, c.req.param('id')))
      .get();
    // Another account's invitation is not found, so its id is not confirmed to exist.
    if (!invitation || (actor.platformRole !== 'admin' && invitation.inviterId !== actor.userId)) {
      throw new HttpError(404, 'invite_not_found');
    }
    c.get('deps')
      .db.update(schema.invitations)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(schema.invitations.id, invitation.id))
      .run();
    return c.body(null, 204);
  });

export default routes;
