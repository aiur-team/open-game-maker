import type { PlacementResult, Vec3 } from '@ogm/contracts';
import { isFree } from '@gm/sdk/motion';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type PlayerState } from './game.js';
import { isOver, solidBoxes, type Plan } from './plan.js';

/** Stands the player here for "Play from here" in the editor, or says why not. */
export function putPlayer(player: PlayerState | undefined, plan: Plan, [x, , z]: Vec3): PlacementResult {
  const body = { x, y: z, radius: PLAYER_RADIUS };
  if (!player || !isOver(plan, x, z) || !isFree(body, { boxes: solidBoxes(plan) }))
    return { ok: false, reason: 'Outside the level' };
  player.position = [x, PLAYER_GROUND_Y, z];
  player.velocity = [0, 0, 0];
  return { ok: true };
}
