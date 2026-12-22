import { createHmac, randomInt, randomUUID } from 'node:crypto';

import { schema } from '@ogm/db';
import { and, eq, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { hashOf } from '../invites/tokens.js';

const CODE_COUNT = 10_000;
/** One host can't use up the codes: sharing another room gives one of his older codes back, and never fails for it. */
const CODES_PER_HOST = 20;

function shareToken(deps: AppDeps, invitationId: string): string {
  // Recover the share URL on retries without storing the bearer token.
  return createHmac('sha256', deps.config.roomGrantSecret)
    .update(`room-share:${invitationId}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}

export function openRoomShare(
  deps: AppDeps,
  room: typeof schema.rooms.$inferSelect,
  nowMs: number,
  ttlMs: number,
): { token: string; code: string; expiresAt: string } {
  const createdAt = new Date(nowMs).toISOString();
  return deps.db.transaction(
    (tx) => {
      tx.update(schema.invitations)
        .set({ roomCode: null })
        .where(
          and(
            isNotNull(schema.invitations.roomCode),
            or(lte(schema.invitations.expiresAt, createdAt), isNotNull(schema.invitations.revokedAt)),
          ),
        )
        .run();

      const existing = tx
        .select({
          id: schema.invitations.id,
          code: schema.invitations.roomCode,
          expiresAt: schema.invitations.expiresAt,
        })
        .from(schema.invitations)
        .where(and(eq(schema.invitations.roomId, room.id), isNotNull(schema.invitations.roomCode)))
        .get();
      if (existing?.code) {
        return { token: shareToken(deps, existing.id), code: existing.code, expiresAt: existing.expiresAt };
      }

      // Rooms that nobody joined go first, then the oldest. By rowid, because two shares can have the same time. The link
      // of such a room goes on working; only its four digits stop.
      const joined = sql`EXISTS (SELECT 1 FROM ${schema.roomMembers} WHERE ${schema.roomMembers.roomId} = ${schema.invitations.roomId}
        AND ${schema.roomMembers.userId} <> ${room.ownerId} AND ${schema.roomMembers.revokedAt} IS NULL)`;
      const held = tx
        .select({ id: schema.invitations.id })
        .from(schema.invitations)
        .where(and(eq(schema.invitations.inviterId, room.ownerId), isNotNull(schema.invitations.roomCode)))
        .orderBy(joined, sql`${schema.invitations}.rowid`)
        .all();
      const spare = held.slice(0, Math.max(0, held.length - CODES_PER_HOST + 1)).map(({ id }) => id);
      if (spare.length)
        tx.update(schema.invitations).set({ roomCode: null }).where(inArray(schema.invitations.id, spare)).run();

      const used = new Set(
        tx
          .select({ code: schema.invitations.roomCode })
          .from(schema.invitations)
          .where(isNotNull(schema.invitations.roomCode))
          .all()
          .map((row) => row.code),
      );
      const first = randomInt(CODE_COUNT);
      for (let offset = 0; offset < CODE_COUNT; offset += 1) {
        const code = String((first + offset) % CODE_COUNT).padStart(4, '0');
        if (used.has(code)) continue;
        const id = `i_${randomUUID()}`;
        const token = shareToken(deps, id);
        const expiresAt = new Date(nowMs + ttlMs).toISOString();
        tx.insert(schema.invitations)
          .values({
            id,
            kind: 'room',
            email: '',
            tokenHash: hashOf(token),
            roomCode: code,
            gameId: room.gameId,
            roomId: room.id,
            inviterId: room.ownerId,
            expiresAt,
            createdAt,
          })
          .run();
        return { token, code, expiresAt };
      }

      throw new HttpError(503, 'room_codes_unavailable');
    },
    { behavior: 'immediate' },
  );
}
