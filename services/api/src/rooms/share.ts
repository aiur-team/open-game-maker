import { createHmac, randomUUID } from 'node:crypto';

import { gameJoinPath } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq, isNotNull, lte, or } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { hashOf } from '../invites/tokens.js';
import { newShortCode } from '../short-codes/codes.js';

function shareToken(deps: AppDeps, invitationId: string): string {
  // The long token of the links before the short codes. The version before still hands it out for a room shared here.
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
          code: schema.invitations.roomCode,
          expiresAt: schema.invitations.expiresAt,
        })
        .from(schema.invitations)
        .where(and(eq(schema.invitations.roomId, room.id), isNotNull(schema.invitations.roomCode)))
        .get();
      if (existing?.code) {
        return { code: existing.code, expiresAt: existing.expiresAt };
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
      return { code, expiresAt };
    },
    { behavior: 'immediate' },
  );
  const game = deps.db
    .select({ slug: schema.games.slug })
    .from(schema.games)
    .where(eq(schema.games.id, room.gameId))
    .get();
  return { ...share, path: game?.slug ? gameJoinPath(game.slug, share.code) : `/join/${share.code}` };
}
