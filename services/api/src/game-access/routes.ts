import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, eq, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { actorFromPrincipal } from '../accounts/actor.js';
import { isQaUser, qaEmails } from '../auth/qa-accounts.js';
import { leaveRooms, ownersToChange, setFurtherOwner } from '../games/further-owners.js';
import { findGame, findVisibleGame, isOwner, ownerFor, ownerNames } from '../games/games.js';
import { hasOwnerRights, mayChangeOwners } from '../games/review-admin.js';
import { memberGames } from '../games/member-games.js';
import { invitedAddresses, withdrawInvitations } from '../invites/invites.js';
import { invalidateGameRoomAccess } from '../rooms/rooms.js';

export const prefix = '/api/v1/games';
const bodySchema = z.object({ access: z.enum(['hide', 'play', 'edit']) }).strict();

/** What a change of a further owner is about, asked by somebody who may make it (#5063). */
function ownerChange(c: Context<ApiBindings>) {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  const game = findVisibleGame(deps.db, c.req.param('gameId') ?? '', actorFromPrincipal(principal));
  if (!mayChangeOwners(deps, game, principal)) throw new HttpError(403, 'not_owner');
  return { deps, gameId: game.id, userId: c.req.param('userId') ?? '', by: principal.userId };
}

const routes = new Hono<ApiBindings>()
  .get('/:gameId/access', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const { db } = deps;
    const game = findVisibleGame(db, c.req.param('gameId'), actorFromPrincipal(principal));
    if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'not_owner');
    const users = db
      .select({
        email: schema.allowedUsers.email,
        role: schema.allowedUsers.role,
        name: schema.user.name,
        userId: schema.user.id,
        access: schema.gameAccess.access,
        inviteGrant: schema.gameGrants.userId,
        earlyGrant: schema.gameEarlyAccess.userId,
      })
      .from(schema.allowedUsers)
      .leftJoin(schema.user, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
      .leftJoin(
        schema.gameAccess,
        and(eq(schema.gameAccess.email, schema.allowedUsers.email), eq(schema.gameAccess.gameId, game.id)),
      )
      .leftJoin(
        schema.gameGrants,
        and(eq(schema.gameGrants.userId, schema.user.id), eq(schema.gameGrants.gameId, game.id)),
      )
      .leftJoin(
        schema.gameEarlyAccess,
        and(eq(schema.gameEarlyAccess.userId, schema.user.id), eq(schema.gameEarlyAccess.gameId, game.id)),
      )
      .all();
    const members = memberGames().includes(game.id);
    /* Test accounts show only to a test maker, on a test game: two of them try what takes two people (#5264). */
    const qa = game.test && isQaUser(db, principal.userId) ? new Set<string>() : qaEmails(db);
    const listed = new Set(users.map(({ email }) => email));
    const waiting = invitedAddresses(db, game.id);
    return c.json({
      users: users
        .filter((user) => !qa.has(user.email))
        .map(({ inviteGrant, earlyGrant, ...user }) => ({
          ...user,
          access:
            (user.userId && isOwner(db, game, user.userId) ? null : user.access) ??
            (authorize(
              {
                userId: user.userId ?? '',
                platformRole: user.role === 'admin' ? 'admin' : 'none',
                capability: user.role === 'player' ? 'player' : 'creator',
              },
              'game.play',
              {
                ownerId: ownerFor(db, game, user.userId ?? ''),
                visibility: game.visibility,
                releaseState: game.releaseState,
                granted: members || inviteGrant !== null || earlyGrant !== null,
              },
            ).ok
              ? 'play'
              : 'hide'),
        }))
        // Opening the email still lets them in, so it can be taken back (#5123).
        .map((user) =>
          user.access === 'hide' && waiting.includes(user.email) ? { ...user, invited: true as const } : user,
        ),
      // They join the list above once they open the email.
      invited: waiting.filter((email) => !listed.has(email)),
    });
  })
  // Whoever sent it: the game's owner decides who may still open one (#5123).
  .delete('/:gameId/invited/:email', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const game = findVisibleGame(deps.db, c.req.param('gameId'), actorFromPrincipal(principal));
    if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'not_owner');
    if (!withdrawInvitations(deps.db, game.id, c.req.param('email'))) throw new HttpError(404, 'invite_not_found');
    return c.body(null, 204);
  })
  .get('/:gameId/owners', (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const game = findVisibleGame(deps.db, c.req.param('gameId'), actorFromPrincipal(principal));
    if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'not_owner');
    const owners = mayChangeOwners(deps, game, principal)
      ? ownersToChange(deps.db, game)
      : ownerNames(deps.db, game).owners;
    return c.json({ ownerId: game.ownerId, owners });
  })
  .put('/:gameId/owners/:userId', (c) => {
    const { deps, gameId, userId, by } = ownerChange(c);
    deps.db.transaction((tx) => setFurtherOwner(tx, gameId, userId, true, by));
    return c.json({ owners: ownerNames(deps.db, findGame(deps.db, gameId)).owners });
  })
  .delete('/:gameId/owners/:userId', async (c) => {
    const { deps, gameId, userId, by } = ownerChange(c);
    deps.db.transaction((tx) => setFurtherOwner(tx, gameId, userId, false, by));
    await leaveRooms(deps, gameId, userId);
    return c.body(null, 204);
  })
  .put('/:gameId/access/:email', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const { db } = c.get('deps');
    const email = c.req.param('email').trim().toLowerCase();
    const { access } = await parseBody(c, bodySchema);
    const updated = { access, updatedBy: principal.userId, updatedAt: new Date().toISOString() };
    let targetUserId: string | undefined;
    db.transaction((tx) => {
      const game = findVisibleGame(tx, c.req.param('gameId'), actorFromPrincipal(principal));
      if (!hasOwnerRights(c.get('deps'), game, principal)) throw new HttpError(403, 'not_owner');
      const target = tx.select().from(schema.allowedUsers).where(eq(schema.allowedUsers.email, email)).get();
      if (!target) throw new HttpError(404, 'user_not_found');
      const account = tx
        .select({ id: schema.user.id })
        .from(schema.user)
        .where(sql`lower(${schema.user.email}) = ${email}`)
        .get();
      targetUserId = account?.id;
      if (account && isOwner(tx, game, account.id)) throw new HttpError(409, 'owner_immutable');
      // An administrator may do everything on every game; no game's owner can take that away.
      if (target.role === 'admin') throw new HttpError(409, 'admin_immutable');
      if (access === 'edit' && target.role === 'player') throw new HttpError(400, 'editor_required');
      const previous = tx
        .select({ access: schema.gameAccess.access })
        .from(schema.gameAccess)
        .where(and(eq(schema.gameAccess.gameId, game.id), eq(schema.gameAccess.email, email)))
        .get();
      if (previous?.access === access && access !== 'hide') return;
      tx.insert(schema.gameAccess)
        .values({ gameId: game.id, email, ...updated })
        .onConflictDoUpdate({ target: [schema.gameAccess.gameId, schema.gameAccess.email], set: updated })
        .run();
      tx.insert(schema.gameAccessAudit)
        .values({
          id: randomUUID(),
          gameId: game.id,
          email,
          previousAccess: previous?.access ?? null,
          access,
          actorId: principal.userId,
          createdAt: updated.updatedAt,
        })
        .run();
      if (account) invalidateArtifactGrants(tx, 'user', account.id);
    });
    if (access === 'hide' && targetUserId)
      await invalidateGameRoomAccess(c.get('deps'), c.req.param('gameId'), targetUserId);
    return c.json({ email, access });
  });

export default routes;
