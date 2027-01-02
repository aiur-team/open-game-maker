import { randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { and, eq, gt, gte, isNull, ne, sql } from 'drizzle-orm';

import { requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { refuseQaActor } from '../auth/qa-accounts.js';
import { getGameAccess, isOwner } from '../games/games.js';
import { hashOf, mint } from './tokens.js';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
/** Per person in a rolling day, for invitations to an address. A host's room codes are neither limited nor counted. */
const INVITE_LIMIT = 10;

// Play and room invitations only; accounts come from the allow list (core#2272).
export type CreateInvitationInput =
  { kind: 'play'; email: string; gameId: string } | { kind: 'room'; email?: string; gameId: string; roomId: string };

export type CreateInvitationOptions = {
  nowMs?: number;
  ttlMs?: number;
  delivery?: 'email' | 'link';
};

export type AcceptResult = { kind: 'play'; gameId: string } | { kind: 'room'; gameId: string; roomId: string };

function requireInvitationCapacity(db: AppDeps['db'], inviterId: string, nowMs: number): void {
  const since = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const recent = db
    .select({ id: schema.invitations.id })
    .from(schema.invitations)
    .where(
      and(
        eq(schema.invitations.inviterId, inviterId),
        gte(schema.invitations.createdAt, since),
        ne(schema.invitations.email, ''),
      ),
    )
    .limit(INVITE_LIMIT)
    .all();
  if (recent.length >= INVITE_LIMIT) throw new HttpError(429, 'invite_rate_limited');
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
    !isOwner(deps.db, game, actor.userId) &&
    getGameAccess(deps.db, game.id, actor.userId) !== 'edit'
  ) {
    throw new HttpError(403, 'not_owner');
  }

  const email = input.email?.trim().toLowerCase() ?? '';
  if (delivery === 'email' && !email) throw new HttpError(400, 'invite_email_required');

  requireInvitationCapacity(deps.db, actor.userId, nowMs);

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

/** Invitations to play this game that nobody has opened yet, and that would still open. */
function unopened(gameId: string, nowMs: number) {
  const { invitations } = schema;
  return and(
    eq(invitations.kind, 'play'),
    eq(invitations.gameId, gameId),
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
    gt(invitations.expiresAt, new Date(nowMs).toISOString()),
  );
}

/**
 * Whether the invitation that gives this account the game still waits in its own confirmed mailbox (#3963). It opens
 * nothing and lets nobody in: a refusal only words itself by it, for the person that email was sent to.
 */
export function hasUnopenedInvitation(db: AppDeps['db'], userId: string, gameId: string, nowMs: number): boolean {
  const { invitations, user } = schema;
  const waiting = db
    .select({ id: invitations.id })
    .from(invitations)
    .innerJoin(user, eq(sql`lower(${user.email})`, sql`lower(${invitations.email})`))
    .where(and(eq(user.id, userId), eq(user.emailVerified, true), unopened(gameId, nowMs)))
    .get();
  return waiting !== undefined;
}

/** Each address such an invitation waits for, once, the oldest first: for the game's owner (#3967). */
export function invitedAddresses(db: AppDeps['db'], gameId: string, nowMs = Date.now()): string[] {
  const { invitations } = schema;
  const waiting = db
    .select({ email: invitations.email })
    .from(invitations)
    .where(and(ne(invitations.email, ''), unopened(gameId, nowMs)))
    .orderBy(invitations.createdAt)
    .all();
  return [...new Set(waiting.map(({ email }) => email.toLowerCase()))];
}

/** Takes back every invitation to this game that still waits for the address; false when none did. */
export function withdrawInvitations(db: AppDeps['db'], gameId: string, email: string, nowMs = Date.now()): boolean {
  const { invitations } = schema;
  const withdrawn = db
    .update(invitations)
    .set({ revokedAt: new Date(nowMs).toISOString() })
    .where(and(eq(sql`lower(${invitations.email})`, email.trim().toLowerCase()), unopened(gameId, nowMs)))
    .run();
  return withdrawn.changes > 0;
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
