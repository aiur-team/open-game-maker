import type { AppDeps } from '../app/types.js';
import { checkFurtherOwner, leaveRooms, setFurtherOwner } from '../games/further-owners.js';
import { findGame } from '../games/games.js';
import { forgetCursor } from '../identity-sync/age.js';
import { sendFurtherOwner } from '../promotions/players.js';

/**
 * Adds or removes a further owner on production and here (#5063). Production goes first, as for `giveGame`: the studio
 * copies further owners from there.
 */
export async function changeFurtherOwner(deps: AppDeps, gameId: string, userId: string, owns: boolean) {
  checkFurtherOwner(deps.db, findGame(deps.db, gameId), userId, owns);
  const production = await sendFurtherOwner(deps, gameId, userId, owns);
  const changed = deps.db.transaction(
    (tx) => {
      forgetCursor(tx);
      return setFurtherOwner(tx, gameId, userId, owns, 'operator');
    },
    {
      behavior: 'immediate',
    },
  );
  if (!owns) await leaveRooms(deps, gameId, userId);
  deps.log({ event: 'further_owner', gameId, userId, owns, changed, production });
  return { gameId, userId, owns, changed, production };
}
