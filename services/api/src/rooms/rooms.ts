import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { canStartBuild } from '../artifacts/grants.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { createInvitation } from '../invites/invites.js';
import { hashOf } from '../invites/tokens.js';
import { getGameAccess, hasGameGrant, mayReachTestGame } from '../games/games.js';
import { requireDeviceMatch, type RoomPrincipal } from './device.js';
import { grantResponse, type RoomGrantResponse } from './grant.js';
import { createRelayRoom, invalidateRelayRoomUser, relayRoomOptions, revokeRelayRoom } from './client.js';
import { requireJoinAccess, requirePlayAccess } from './play-access.js';
import { openRoomShare } from './share.js';
import { seatCount } from './seat-count.js';

const ROOM_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type UserPrincipal = Extract<Principal, { kind: 'user' }>;
type RoomRow = typeof schema.rooms.$inferSelect;
type RelayOptions = NonNullable<Awaited<ReturnType<typeof relayRoomOptions>>>;
type RoomChoice = { room: RoomRow; options?: RelayOptions };
const pendingCreations = new WeakMap<AppDeps, Map<string, Promise<RoomChoice>>>();

function pendingFor(deps: AppDeps): Map<string, Promise<RoomChoice>> {
  const existing = pendingCreations.get(deps);
  if (existing) return existing;
  const created = new Map<string, Promise<RoomChoice>>();
  pendingCreations.set(deps, created);
  return created;
}

/** The room's host: whoever created it. Any player who may play the game can host its rooms (Kevin, 2026-12-09). */
function requireRoomOwner(room: RoomRow, principal: UserPrincipal): void {
  if (room.ownerId !== principal.userId) throw new HttpError(403, 'not_owner');
}

export async function createRoom(
  deps: AppDeps,
  principal: RoomPrincipal,
  input: {
    gameId: string;
    branchId: string;
    buildId: string;
    initialPhase?: RoomRow['initialPhase'];
    maxPlayers?: number;
    minPlayers?: number;
    protocol?: 1 | 2;
    teams?: 'none' | 'alternate';
    spectators?: 'off' | 'on';
    pauseOnDisconnect?: boolean;
    rulesetHash?: string;
    mode?: string;
    requireMatch?: boolean;
  },
  nowMs = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<RoomGrantResponse> {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, input.gameId)).get();
  if (!game) throw new HttpError(404, 'game_not_found');
  /* "Any player can host and any other player can join" (Kevin, 2026-12-09): hosting needs only the right to play,
   * checked exactly as joining checks it. The host owns the room, never the game. */
  requirePlayAccess(deps, principal, game);

  const initialPhase = input.initialPhase ?? 'editing';
  const playBuild = initialPhase === 'playing' ? input.buildId : undefined;
  if (playBuild && currentPublishedBuild(deps, game.id) && !canStartBuild(deps, game, principal, playBuild))
    throw new HttpError(409, 'room_build_unavailable');
  const maxPlayers = seatCount(input.maxPlayers);
  const requestedOptions = {
    protocol: input.protocol ?? 1,
    mode: input.mode ?? 'host',
    teams: input.teams ?? 'none',
    spectators: input.spectators ?? 'off',
    pauseOnDisconnect: input.pauseOnDisconnect ?? true,
    rulesetHash: input.rulesetHash ?? '',
  };
  const playConfiguration = playBuild === undefined ? '' : JSON.stringify([playBuild, maxPlayers, requestedOptions]);
  const key = `${input.gameId}\0${input.branchId}\0${principal.userId}\0${initialPhase}\0${playConfiguration}`;
  const pending = pendingFor(deps);
  let creation = pending.get(key);
  const sharedCreation = creation !== undefined;
  if (!creation) {
    creation = (async () => {
      const existing = deps.db
        .select()
        .from(schema.rooms)
        .where(
          and(
            eq(schema.rooms.gameId, input.gameId),
            eq(schema.rooms.branchId, input.branchId),
            eq(schema.rooms.ownerId, principal.userId),
            eq(schema.rooms.initialPhase, initialPhase),
            playBuild === undefined ? undefined : eq(schema.rooms.buildId, playBuild),
            isNull(schema.rooms.endedAt),
          ),
        )
        .orderBy(desc(sql`rowid`))
        .get();
      if (existing) {
        // A departed host that forfeited their seat cannot return, but its guests can finish their match.
        const options = await relayRoomOptions(deps, existing.id, fetchImpl);
        const requiresPlayMatch = playBuild !== undefined && input.requireMatch;
        if (options?.ownerCanRejoin && (!requiresPlayMatch || matches(existing, options))) {
          return { room: existing, options };
        }
        // A lost relay cannot tell the API to close its rooms (§2370).
        if (!options) {
          recordRoomEnded(deps, existing.id, { reason: 'relay_gone', endedAt: new Date(nowMs).toISOString() });
        }
      }
      await endLostPlayingRooms(deps, game, principal, existing?.id, nowMs, fetchImpl);

      const created = await createRelayRoom(
        deps,
        {
          gameId: input.gameId,
          branchId: input.branchId,
          buildId: input.buildId,
          ownerId: principal.userId,
          maxPlayers,
          ...(input.minPlayers === undefined ? {} : { minPlayers: input.minPlayers }),
          ...(input.initialPhase === undefined ? {} : { initialPhase }),
          ...(input.protocol === undefined ? {} : { protocol: input.protocol }),
          ...(input.teams === undefined ? {} : { teams: input.teams }),
          ...(input.spectators === undefined ? {} : { spectators: input.spectators }),
          ...(input.pauseOnDisconnect === undefined ? {} : { pauseOnDisconnect: input.pauseOnDisconnect }),
          ...(input.rulesetHash === undefined ? {} : { rulesetHash: input.rulesetHash }),
          ...(input.mode === undefined ? {} : { mode: input.mode }),
        },
        fetchImpl,
      );
      const room: RoomRow = {
        id: created.roomId,
        gameId: input.gameId,
        branchId: input.branchId,
        buildId: input.buildId,
        ownerId: principal.userId,
        maxPlayers,
        initialPhase,
        createdAt: new Date(nowMs).toISOString(),
        endedAt: null,
        endReason: null,
      };
      deps.db.insert(schema.rooms).values(room).run();
      return { room };
    })();
    pending.set(key, creation);
  }
  let choice: RoomChoice;
  try {
    choice = await creation;
  } finally {
    if (pending.get(key) === creation) pending.delete(key);
  }
  const { room, options } = choice;
  if (input.requireMatch) {
    if (room.buildId !== input.buildId || room.maxPlayers !== maxPlayers)
      throw new HttpError(409, 'room_options_mismatch');
    const resolvedOptions = options ?? (sharedCreation ? await relayRoomOptions(deps, room.id, fetchImpl) : undefined);
    if (sharedCreation && !resolvedOptions?.ownerCanRejoin) throw new HttpError(503, 'rooms_unavailable');
    if (resolvedOptions && !matches(room, resolvedOptions)) {
      throw new HttpError(409, 'room_options_mismatch');
    }
  }
  return grantResponse(deps, room, principal, 'owner', nowMs);

  function matches(room: RoomRow, options: RelayOptions): boolean {
    return (
      room.buildId === input.buildId &&
      room.maxPlayers === maxPlayers &&
      options.protocol === requestedOptions.protocol &&
      options.mode === requestedOptions.mode &&
      options.teams === requestedOptions.teams &&
      options.spectators === requestedOptions.spectators &&
      options.pauseOnDisconnect === requestedOptions.pauseOnDisconnect &&
      options.rulesetHash === requestedOptions.rulesetHash
    );
  }
}

/** The host's other open playing rooms on a replaced build that the relay no longer has: their end was never reported,
 * and each would keep its build open to its players (#4206). A relay that does not answer leaves them as they are. */
async function endLostPlayingRooms(
  deps: AppDeps,
  game: typeof schema.games.$inferSelect,
  principal: RoomPrincipal,
  checked: string | undefined,
  nowMs: number,
  fetchImpl: typeof fetch,
): Promise<void> {
  const open = deps.db
    .select({ id: schema.rooms.id, buildId: schema.rooms.buildId })
    .from(schema.rooms)
    .where(
      and(
        eq(schema.rooms.gameId, game.id),
        eq(schema.rooms.ownerId, principal.userId),
        eq(schema.rooms.initialPhase, 'playing'),
        isNull(schema.rooms.endedAt),
      ),
    )
    .all()
    .filter(({ id, buildId }) => id !== checked && !canStartBuild(deps, game, principal, buildId));
  for (const { id } of open) {
    const options = await relayRoomOptions(deps, id, fetchImpl).catch(() => undefined);
    if (options === null) recordRoomEnded(deps, id, { reason: 'relay_gone', endedAt: new Date(nowMs).toISOString() });
  }
}

export async function createRoomInvitation(
  deps: AppDeps,
  principal: UserPrincipal,
  roomId: string,
  input: { email?: string },
  nowMs = Date.now(),
  origin = deps.config.appOrigin,
): Promise<{ url: string; expiresAt: string; code?: string }> {
  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId)).get();
  if (!room) throw new HttpError(404, 'room_not_found');
  requireRoomOwner(room, principal);
  if (room.endedAt) throw new HttpError(410, 'room_ended');

  const actor = actorFromPrincipal(principal);
  requireAuthorization(authorize(actor, 'member.invite', { inviteKind: 'room' }));
  const created = input.email
    ? await createInvitation(
        deps,
        actor,
        { kind: 'room', email: input.email, gameId: room.gameId, roomId },
        { nowMs, ttlMs: ROOM_INVITE_TTL_MS, delivery: 'link' },
      )
    : openRoomShare(deps, room, nowMs, ROOM_INVITE_TTL_MS);
  const url = `${origin.replace(/\/$/, '')}/join/${created.token}`;
  return { url, expiresAt: created.expiresAt, ...('code' in created ? { code: created.code } : {}) };
}

export async function joinRoom(
  deps: AppDeps,
  principal: RoomPrincipal,
  token: string,
  nowMs = Date.now(),
  expectedPin?: { gameId: string; branchId: string; buildId: string },
): Promise<RoomGrantResponse> {
  const invitation = deps.db
    .select()
    .from(schema.invitations)
    .where(
      /^\d{4}$/.test(token) ? eq(schema.invitations.roomCode, token) : eq(schema.invitations.tokenHash, hashOf(token)),
    )
    .get();
  if (!invitation || invitation.kind !== 'room' || !invitation.gameId || !invitation.roomId) {
    throw new HttpError(410, 'invite_gone');
  }
  if (invitation.revokedAt || Date.parse(invitation.expiresAt) <= nowMs) throw new HttpError(410, 'invite_gone');
  if (invitation.email && invitation.acceptedAt && invitation.acceptedBy !== principal.userId)
    throw new HttpError(410, 'invite_gone');

  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, invitation.roomId)).get();
  if (!room || room.gameId !== invitation.gameId) throw new HttpError(410, 'invite_gone');
  requireDeviceMatch(principal, room.initialPhase);
  if (room.endedAt) throw new HttpError(410, 'room_ended');
  if (
    expectedPin &&
    (room.gameId !== expectedPin.gameId ||
      room.branchId !== expectedPin.branchId ||
      room.buildId !== expectedPin.buildId)
  ) {
    throw new HttpError(409, 'room_pin_mismatch');
  }
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, room.gameId)).get();
  if (!game) throw new HttpError(410, 'invite_gone');
  requireJoinAccess(deps, principal, game, nowMs);

  if (invitation.email) {
    const directory = deps.registry.userDirectory;
    if (!directory) throw new HttpError(503, 'user_directory_unavailable');
    const email = await directory.emailForUser(principal.userId);
    if (!email) throw new HttpError(503, 'user_directory_unavailable');
    if (email.toLowerCase() !== invitation.email.toLowerCase()) {
      throw new HttpError(403, 'invite_email_mismatch');
    }
  }

  deps.db.transaction((tx) => {
    if (game.ownerId !== principal.userId && getGameAccess(tx, game.id, principal.userId) === 'hide') {
      throw new HttpError(403, 'game_hidden');
    }
    const fresh = tx.select().from(schema.invitations).where(eq(schema.invitations.id, invitation.id)).get();
    if (!fresh || fresh.revokedAt || Date.parse(fresh.expiresAt) <= nowMs) throw new HttpError(410, 'invite_gone');
    if (fresh.email && fresh.acceptedAt && fresh.acceptedBy !== principal.userId)
      throw new HttpError(410, 'invite_gone');

    const existing = tx
      .select()
      .from(schema.roomMembers)
      .where(and(eq(schema.roomMembers.roomId, room.id), eq(schema.roomMembers.userId, principal.userId)))
      .get();
    if (existing?.revokedAt) throw new HttpError(403, 'membership_revoked');
    const acceptedAt = fresh.acceptedAt ?? new Date(nowMs).toISOString();
    if (fresh.email && !fresh.acceptedAt) {
      tx.update(schema.invitations)
        .set({ acceptedAt, acceptedBy: principal.userId })
        .where(and(eq(schema.invitations.id, fresh.id), isNull(schema.invitations.acceptedAt)))
        .run();
    }
    if (!existing) {
      tx.insert(schema.roomMembers)
        .values({ roomId: room.id, userId: principal.userId, invitationId: fresh.id, joinedAt: acceptedAt })
        .run();
    }
  });

  const role = room.ownerId === principal.userId ? 'owner' : 'player';
  return grantResponse(deps, room, principal, role, nowMs);
}

export async function freshRoomGrant(
  deps: AppDeps,
  principal: RoomPrincipal,
  roomId: string,
  nowMs = Date.now(),
): Promise<RoomGrantResponse> {
  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId)).get();
  if (!room) throw new HttpError(404, 'room_not_found');
  requireDeviceMatch(principal, room.initialPhase);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, room.gameId)).get();
  if (!game || !mayReachTestGame(game, actorFromPrincipal(principal))) throw new HttpError(404, 'game_not_found');
  if (principal.capability === 'player' || principal.deviceId) {
    requireAuthorization(
      authorize(actorFromPrincipal(principal), 'game.play', {
        ownerId: game.ownerId,
        visibility: game.visibility,
        releaseState: game.releaseState,
        granted: hasGameGrant(deps.db, game.id, principal.userId),
        gameAccess: getGameAccess(deps.db, game.id, principal.userId),
      }),
    );
  }
  if (room.ownerId === principal.userId) {
    requireRoomOwner(room, principal);
    return grantResponse(deps, room, principal, 'owner', nowMs);
  }
  if (getGameAccess(deps.db, room.gameId, principal.userId) === 'hide') throw new HttpError(403, 'game_hidden');
  const member = deps.db
    .select()
    .from(schema.roomMembers)
    .where(and(eq(schema.roomMembers.roomId, roomId), eq(schema.roomMembers.userId, principal.userId)))
    .get();
  if (!member || member.revokedAt) throw new HttpError(403, 'not_room_member');
  return grantResponse(deps, room, principal, 'player', nowMs);
}

export async function invalidateGameRoomAccess(
  deps: AppDeps,
  gameId: string,
  userId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const rooms = deps.db
    .select()
    .from(schema.rooms)
    .where(and(eq(schema.rooms.gameId, gameId), isNull(schema.rooms.endedAt)))
    .all();
  await Promise.all(rooms.map((room) => invalidateRelayRoomUser(deps, room.id, userId, fetchImpl)));
}

export async function revokeRoomAccess(
  deps: AppDeps,
  principal: UserPrincipal,
  roomId: string,
  input: { jti?: string; userId?: string },
  nowMs = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId)).get();
  if (!room) throw new HttpError(404, 'room_not_found');
  requireRoomOwner(room, principal);
  if (room.endedAt) throw new HttpError(410, 'room_ended');
  // Recorded first: the seat also opens the room's build (#4206), even when the relay cannot be told.
  if (input.userId) {
    deps.db
      .update(schema.roomMembers)
      .set({ revokedAt: new Date(nowMs).toISOString() })
      .where(and(eq(schema.roomMembers.roomId, roomId), eq(schema.roomMembers.userId, input.userId)))
      .run();
  }
  await revokeRelayRoom(deps, roomId, input, fetchImpl);
}

export function recordRoomEnded(deps: AppDeps, roomId: string, input: { reason: string; endedAt: string }): void {
  const room = deps.db.select().from(schema.rooms).where(eq(schema.rooms.id, roomId)).get();
  if (!room) throw new HttpError(404, 'room_not_found');
  if (room.endedAt) return;
  deps.db.transaction((tx) => {
    tx.update(schema.rooms)
      .set({ endedAt: input.endedAt, endReason: input.reason })
      .where(and(eq(schema.rooms.id, roomId), isNull(schema.rooms.endedAt)))
      .run();
    tx.update(schema.invitations).set({ roomCode: null }).where(eq(schema.invitations.roomId, roomId)).run();
  });
}
