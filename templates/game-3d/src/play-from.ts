import type { PlacementResult, Vec3 } from '@ogm/contracts';
import { isFree } from '@gm/sdk/motion';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type LevelDesign, type PlayerState } from './game.js';
import { walls } from './walls.js';

/** Stands the player here for "Play from here" in the editor, or says why not. */
export function putPlayer(player: PlayerState | undefined, design: LevelDesign, [x, , z]: Vec3): PlacementResult {
  const half = design.globals['level.size'] / 2;
  const isInside = Math.abs(x) < half && Math.abs(z) < half;
  if (!player || !isInside || !isFree({ x, y: z, radius: PLAYER_RADIUS }, { boxes: walls(design) }))
    return { ok: false, reason: 'Outside the level' };
  player.position = [x, PLAYER_GROUND_Y, z];
  player.velocity = [0, 0, 0];
  return { ok: true };
}
