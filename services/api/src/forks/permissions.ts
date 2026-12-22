import { authorize, type Actor } from '@ogm/policy';

import type { GameRow } from '../games/games.js';

export function canManageForks(game: GameRow, actor: Actor): boolean {
  return (
    (game.ownerId === actor.userId || actor.platformRole === 'admin') &&
    authorize(actor, 'game.edit', { ownerId: game.ownerId }).ok
  );
}
