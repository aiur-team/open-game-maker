import { createHmac, randomUUID } from 'node:crypto';

import { gameJoinPath } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNotNull, lte, or } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { hashOf } from '../invites/tokens.js';
import { newShortCode } from '../short-codes/codes.js';

function shareToken(deps: AppDeps, invitationId: string): string {
  // The long token of a room's link, made again from its id instead of stored.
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
  short = false,
): { path: string; code: string; expiresAt: string } {
  const createdAt = new Date(nowMs).toISOString();
  const share = deps.db.transaction(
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
        return { id: existing.id, code: existing.code, expiresAt: existing.expiresAt };
      }

      const code = newShortCode(
        (taken) =>
          tx
            .select({ id: schema.invitations.id })
            .from(schema.invitations)
            .where(eq(schema.invitations.roomCode, taken))
            .get() !== undefined,
      );
      const id = `i_${randomUUID()}`;
      const expiresAt = new Date(nowMs + ttlMs).toISOString();
      tx.insert(schema.invitations)
        .values({
          id,
          kind: 'room',
          email: '',
          tokenHash: hashOf(shareToken(deps, id)),
          roomCode: code,
          gameId: room.gameId,
          roomId: room.id,
          inviterId: room.ownerId,
          expiresAt,
          createdAt,
        })
        .run();
      return { id, code, expiresAt };
    },
    { behavior: 'immediate' },
  );
  const { id, code, expiresAt } = share;
  // An app from before the short links does not ask for one, and could not open it.
  if (!short) return { code, expiresAt, path: `/join/${shareToken(deps, id)}` };
  const game = deps.db
    .select({ slug: schema.games.slug })
    .from(schema.games)
    .where(eq(schema.games.id, room.gameId))
    .get();
  return { code, expiresAt, path: game?.slug ? gameJoinPath(game.slug, code) : `/join/${code}` };
}
