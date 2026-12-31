import type { PlacementResult, Vec3 } from '@ogm/contracts';

import { PLAYER_GROUND_Y, type LevelDesign, type PlayerState } from './game.js';

/** How far from the middle a player can walk. */
export const playerReach = (design: LevelDesign) => design.globals['level.size'] / 2 - 0.5;

/** Stands the player here for "Play from here" in the editor, or says why not. */
export function putPlayer(player: PlayerState | undefined, design: LevelDesign, [x, , z]: Vec3): PlacementResult {
  const reach = playerReach(design);
  if (!player || Math.abs(x) > reach || Math.abs(z) > reach) return { ok: false, reason: 'Outside the level' };
  player.position = [x, PLAYER_GROUND_Y, z];
  player.velocity = [0, 0, 0];
  return { ok: true };
}
