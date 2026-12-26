import { createHash, timingSafeEqual } from 'node:crypto';

import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';

import { appPageOrigin } from '../app/browser-origins.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import type { AppDeps } from '../app/types.js';
import { readRoomCode } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { hashOf } from '../invites/tokens.js';
import { acceptInvitation } from '../invites/invites.js';
import { clientIp, createRateLimiter } from '../auth/rate-limit.js';
import { deviceMatchRequest, roomPrincipal } from './device.js';
import {
  createRoom,
  createRoomInvitation,
  freshRoomGrant,
  joinRoom,
  recordRoomEnded,
  revokeRoomAccess,
} from './rooms.js';

export const prefix = '/';

const joinLimiters = new WeakMap<
  AppDeps,
  {
    ip: ReturnType<typeof createRateLimiter>;
    codeAccount: ReturnType<typeof createRateLimiter>;
  }
>();

export function setup(deps: AppDeps): void {
  joinLimiters.set(deps, { ip: createRateLimiter(10), codeAccount: createRateLimiter(10) });
}

function joinLimiter(c: Context<ApiBindings>) {
  const limiter = joinLimiters.get(c.get('deps'));
  if (!limiter) throw new Error('rooms context used before setup');
  return limiter;
}

/** Whether a room code belongs to an invitation that is still open. */
function isOpenCode(deps: AppDeps, code: string): boolean {
  const { revokedAt, expiresAt } = schema.invitations;
  const invitation = deps.db
    .select({ revokedAt, expiresAt })
    .from(schema.invitations)
    .where(eq(schema.invitations.roomCode, code))
    .get();
  return !!invitation && !invitation.revokedAt && Date.parse(invitation.expiresAt) > Date.now();
}

/**
 * Refuses a wrong room code, and after ten wrong ones in an hour every code from that address or account: a code is short
 * enough to guess, so guessing has to be slow. A right code counts nowhere. Nor does a link: nobody guesses its 128 bits (#3914).
 */
function requireRoomCode(c: Context<ApiBindings>, code: string): void {
  const { ip, codeAccount } = joinLimiter(c);
  const tries = [
    { limit: ip, key: clientIp(c.req.raw.headers) },
    { limit: codeAccount, key: roomPrincipal(c).userId },
  ];
  const spent = tries.filter(({ limit, key }) => limit.spent(key));
  if (spent.length > 0) {
    // The page names the time from which a code works again (#3958).
    const resetAt = Math.max(...spent.map(({ limit, key }) => limit.resetAt(key) ?? 0));
    const details = resetAt > 0 ? { resetsAt: new Date(resetAt).toISOString() } : undefined;
    throw new HttpError(429, 'rate_limited', undefined, details);
  }
  if (isOpenCode(c.get('deps'), code)) return;
  for (const { limit, key } of tries) limit(key);
  throw new HttpError(410, 'invite_gone');
}

const invitationBody = z.object({ email: z.email().optional() }).strict();
const createRoomBody = z
  .object({
    branchId: z.string().min(1),
    buildId: z.string().min(1),
    initialPhase: z.enum(['playing', 'editing']).optional(),
    maxPlayers: z.number().int().optional(),
    minPlayers: z.number().int().min(1).optional(),
    /* Protocol 2 room options (#497 §4.7); a body without them still creates a v1 room. */
    protocol: z.union([z.literal(1), z.literal(2)]).optional(),
    teams: z.enum(['none', 'alternate']).optional(),
    spectators: z.enum(['off', 'on']).optional(),
    pauseOnDisconnect: z.boolean().optional(),
    rulesetHash: z.string().max(64).optional(),
    mode: z.string().min(1).max(32).optional(),
    requireMatch: z.boolean().optional(),
  })
  .strict();
const revokeBody = z
  .object({ jti: z.string().min(1).optional(), userId: z.string().min(1).optional() })
  .strict()
  .refine((body) => body.jti !== undefined || body.userId !== undefined);
const endedBody = z
  .object({
    reason: z.enum(['host-left', 'owner-closed', 'idle', 'revoked', 'abandoned']),
    endedAt: z.iso.datetime(),
  })
  .strict();

function requireRoomsSecret(c: Context<ApiBindings>): void {
  const match = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '');
  if (!match) throw new HttpError(401, 'unauthenticated');
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!timingSafeEqual(digest(match[1]), digest(c.get('deps').config.roomsInternalSecret))) {
    throw new HttpError(401, 'unauthenticated');
  }
}

const routes = new Hono<ApiBindings>()
  .post('/api/v1/games/:gameId/rooms', async (c) => {
    const principal = roomPrincipal(c);
    c.header('cache-control', 'no-store');
    return c.json(
      await createRoom(c.get('deps'), principal, {
        gameId: c.req.param('gameId'),
        ...deviceMatchRequest(principal, await parseBody(c, createRoomBody)),
      }),
      201,
    );
  })
  .get('/api/v1/join/:inviteToken', async (c) => {
    const principal = roomPrincipal(c);
    const token = c.req.param('inviteToken');
    const code = readRoomCode(token);
    if (code) requireRoomCode(c, code);
    c.header('cache-control', 'no-store');
    const { gameId, branchId, buildId } = c.req.query();
    const anyExpected = gameId !== undefined || branchId !== undefined || buildId !== undefined;
    if (anyExpected && (!gameId || !branchId || !buildId)) throw new HttpError(400, 'invalid_room_pin');
    const expectedPin = gameId && branchId && buildId ? { gameId, branchId, buildId } : undefined;
    const deps = c.get('deps');
    const invitation = deps.db
      .select()
      .from(schema.invitations)
      .where(eq(schema.invitations.tokenHash, hashOf(token)))
      .get();
    // A play invitation's mail link opens /join too: accepting it grants play on the game.
    if (invitation?.kind === 'play') {
      /* A play invitation grants game access, which only a signed-in person may accept. */
      if (principal.deviceId) throw new HttpError(403, 'forbidden');
      if (expectedPin) throw new HttpError(400, 'invalid_room_pin');
      return c.json(await acceptInvitation(deps, token, principal.userId));
    }
    return c.json(await joinRoom(deps, principal, token, Date.now(), expectedPin));
  })
  .get('/api/v1/rooms/:roomId/grant', async (c) => {
    const principal = roomPrincipal(c);
    c.header('cache-control', 'no-store');
    return c.json(await freshRoomGrant(c.get('deps'), principal, c.req.param('roomId')));
  })
  .post('/api/v1/rooms/:roomId/invites', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    c.header('cache-control', 'no-store');
    return c.json(
      await createRoomInvitation(
        c.get('deps'),
        principal,
        c.req.param('roomId'),
        { ...(await parseBody(c, invitationBody)), short: c.req.query('link') === 'short' },
        undefined,
        appPageOrigin(c.get('deps').config, c.req.raw),
      ),
      201,
    );
  })
  .post('/api/v1/rooms/:roomId/revoke', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    await revokeRoomAccess(c.get('deps'), principal, c.req.param('roomId'), await parseBody(c, revokeBody));
    return c.body(null, 204);
  })
  .post('/internal/rooms/:roomId/ended', async (c) => {
    requireRoomsSecret(c);
    recordRoomEnded(c.get('deps'), c.req.param('roomId'), await parseBody(c, endedBody));
    return c.body(null, 204);
  });

export default routes;
