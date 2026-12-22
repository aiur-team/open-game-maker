import { schema } from '@ogm/db';
import type { Actor } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { accountRoleForUser } from '../accounts/actor.js';
import type { AppDeps } from '../app/types.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';

/**
 * Who writes to a game's agent: everybody who may edit the game, each in a chat of their own (Kevin on #3791,
 * 2026-12-22). An editor hears nothing from the owner's design notes and stops no work, as elsewhere in the app.
 */
export type Sender = 'owner' | 'admin' | 'editor';

/** Nothing for somebody who may not edit the game now. */
export function senderOf(deps: AppDeps, game: GameRow, person: Actor): Sender | undefined {
  if (!isCurrentGameEditor(deps, game, person)) return undefined;
  if (game.ownerId === person.userId) return 'owner';
  return person.platformRole === 'admin' ? 'admin' : 'editor';
}

/** The same without a request: a task's chat answers after the request has ended, or after a restart. */
export function senderNow(deps: AppDeps, gameId: string, userId: string): Sender | undefined {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game) return undefined;
  if (game.ownerId === userId) return 'owner';
  const role = accountRoleForUser(deps.db, userId);
  if (role !== 'maker' && role !== 'admin') return undefined;
  return senderOf(deps, game, { userId, capability: 'creator', platformRole: role === 'admin' ? 'admin' : 'none' });
}
