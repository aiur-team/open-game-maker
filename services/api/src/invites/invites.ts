import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { and, eq, gte, ne } from 'drizzle-orm';

import { requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { refuseQaActor } from '../auth/qa-accounts.js';
import { getGameAccess } from '../games/games.js';
import { hashOf, mint } from './tokens.js';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
// In a rolling day, per person. An addressed invitation can send mail; a room code sends nothing, and every new online
// room needs one, so an evening of play must not use up the first limit.
const DAILY_LIMIT = { addressed: 10, roomCode: 100 };

// Play and room invitations only; accounts come from the allow list (core#2272).
export type CreateInvitationInput =
  { kind: 'play'; email: string; gameId: string } | { kind: 'room'; email?: string; gameId: string; roomId: string };

export type CreateInvitationOptions = {
  nowMs?: number;
  ttlMs?: number;
  delivery?: 'email' | 'link';
};

export type AcceptResult = { kind: 'play'; gameId: string } | { kind: 'room'; gameId: string; roomId: string };

export function requireInvitationCapacity(
  db: Pick<AppDeps['db'], 'select'>,
  inviterId: string,
  kind: keyof typeof DAILY_LIMIT,
  nowMs: number,
): void {
  const since = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const recent = db
    .select({ id: schema.invitations.id })
    .from(schema.invitations)
    .where(
      and(
        eq(schema.invitations.inviterId, inviterId),
        gte(schema.invitations.createdAt, since),
        kind === 'roomCode' ? eq(schema.invitations.email, '') : ne(schema.invitations.email, ''),
      ),
    )
    .limit(DAILY_LIMIT[kind])
    .all();
  if (recent.length >= DAILY_LIMIT[kind]) throw new HttpError(429, 'invite_rate_limited');
}

export async function createInvitation(
  deps: AppDeps,
  actor: Actor,
  input: CreateInvitationInput,
  options: CreateInvitationOptions = {},
): Promise<{ id: string; expiresAt: string; token: string }> {
  const { nowMs = Date.now(), ttlMs = INVITE_TTL_MS, delivery = 'email' } = options;
  requireAuthorization(authorize(actor, 'member.invite', { inviteKind: input.kind }));
  refuseQaActor(deps.db, actor.userId);

  const game = deps.db
    .select({ id: schema.games.id, ownerId: schema.games.ownerId, test: schema.games.test })
    .from(schema.games)
    .where(eq(schema.games.id, input.gameId))
    .get();
  if (!game || game.test) throw new HttpError(404, 'game_not_found');
  // Play access is the game's to give: its owner, an account with Edit access to it, or an admin. Room invitations
  // come only from createRoomInvitation, which checks the room's host.
  if (
    input.kind === 'play' &&
    actor.platformRole !== 'admin' &&
    game.ownerId !== actor.userId &&
    getGameAccess(deps.db, game.id, actor.userId) !== 'edit'
  ) {
    throw new HttpError(403, 'not_owner');
  }

  const email = input.email?.trim().toLowerCase() ?? '';
  if (delivery === 'email' && !email) throw new HttpError(400, 'invite_email_required');

  requireInvitationCapacity(deps.db, actor.userId, 'addressed', nowMs);

  const id = `i_${randomUUID()}`;
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlMs).toISOString();
  const token = mint();
  deps.db
    .insert(schema.invitations)
    .values({
      id,
      kind: input.kind,
      email,
      tokenHash: token.hash,
      gameId: input.gameId,
      roomId: input.kind === 'room' ? input.roomId : null,
      inviterId: actor.userId,
      expiresAt,
      createdAt,
    })
    .run();

  if (delivery === 'email') {
    const mail = deps.registry.mailSender;
    if (!mail) {
      deps.db.delete(schema.invitations).where(eq(schema.invitations.id, id)).run();
      throw new HttpError(503, 'mail_sender_unavailable');
    }
    try {
      const path =
        input.kind === 'play' ? `/welcome?${new URLSearchParams({ invite: token.token })}` : `/join/${token.token}`;
      await mail.send({
        to: email,
        subject: 'Your Open Game Maker invitation',
        text: `Open this invitation before it expires: ${deps.config.appOrigin}${path}`,
      });
    } catch {
      deps.db.delete(schema.invitations).where(eq(schema.invitations.id, id)).run();
      deps.log({ event: 'invite-mail-failed', inviteId: id, reason: 'send_failed' });
      throw new HttpError(502, 'mail_failed');
    }
  }
  return { id, expiresAt, token: token.token };
}

export async function acceptInvitation(
  deps: AppDeps,
  token: string,
  userId: string,
  nowMs = Date.now(),
): Promise<AcceptResult> {
  const invitation = deps.db
    .select()
    .from(schema.invitations)
    .where(eq(schema.invitations.tokenHash, hashOf(token)))
    .get();
  if (!invitation || isTestInvitation(deps.db, invitation.gameId)) throw new HttpError(404, 'invite_not_found');
  if (invitation.revokedAt || (!invitation.acceptedAt && Date.parse(invitation.expiresAt) <= nowMs)) {
    throw new HttpError(410, 'invite_gone');
  }
  if (invitation.email) {
    const directory = deps.registry.userDirectory;
    if (!directory) throw new HttpError(503, 'user_directory_unavailable');
    const email = await directory.emailForUser(userId);
    if (!email) throw new HttpError(503, 'user_directory_unavailable');
    if (invitation.email.toLowerCase() !== email.toLowerCase()) throw new HttpError(403, 'invite_email_mismatch');
  }

  return deps.db.transaction((tx) => {
    const fresh = tx.select().from(schema.invitations).where(eq(schema.invitations.id, invitation.id)).get();
    if (!fresh || fresh.revokedAt) throw new HttpError(410, 'invite_gone');
    if (isTestInvitation(tx, fresh.gameId)) throw new HttpError(404, 'invite_not_found');
    // The invitee reopening their accepted play link goes back to the game; anyone else finds it gone.
    if (fresh.acceptedAt) {
      if (fresh.kind === 'play' && fresh.acceptedBy === userId) return { kind: 'play', gameId: fresh.gameId };
      throw new HttpError(410, 'invite_gone');
    }
    if (Date.parse(fresh.expiresAt) <= nowMs) throw new HttpError(410, 'invite_gone');
    const acceptedAt = new Date(nowMs).toISOString();
    tx.update(schema.invitations)
      .set({ acceptedAt, acceptedBy: userId })
      .where(eq(schema.invitations.id, fresh.id))
      .run();
    // The invitee signed in on the open invitation; keep them allowed once it is accepted.
    if (fresh.email) {
      tx.insert(schema.allowedUsers)
        .values({
          email: fresh.email.trim().toLowerCase(),
          role: 'player',
          addedBy: fresh.inviterId,
          addedAt: acceptedAt,
        })
        .onConflictDoNothing()
        .run();
    }

    if (fresh.kind === 'play') {
      tx.insert(schema.gameGrants)
        .values({ gameId: fresh.gameId, userId, sourceInviteId: fresh.id })
        .onConflictDoNothing()
        .run();
      return { kind: 'play', gameId: fresh.gameId };
    }
    if (!fresh.roomId) throw new HttpError(410, 'invite_gone');
    return { kind: 'room', gameId: fresh.gameId, roomId: fresh.roomId };
  });
}

function isTestInvitation(db: AppDeps['db'], gameId: string): boolean {
  return Boolean(
    db.select({ test: schema.games.test }).from(schema.games).where(eq(schema.games.id, gameId)).get()?.test,
  );
}

export function invitationResponse(invitation: typeof schema.invitations.$inferSelect) {
  return {
    id: invitation.id,
    kind: invitation.kind,
    email: invitation.email,
    gameId: invitation.gameId,
    roomId: invitation.roomId,
    inviterId: invitation.inviterId,
    expiresAt: invitation.expiresAt,
    acceptedAt: invitation.acceptedAt,
    revokedAt: invitation.revokedAt,
    createdAt: invitation.createdAt,
  };
}
