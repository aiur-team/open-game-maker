import type { Box } from '@gm/sdk/motion';

import type { LevelDesign } from './game.js';

const THICK = 0.25;

/** The walls round the level. The scene draws these boxes and `slide` stops at them, so a wall is never only a picture. */
export function walls({ globals: { 'level.size': size } }: LevelDesign): Box[] {
  return [
    { x: 0, y: -size / 2, width: size, height: THICK },
    { x: 0, y: size / 2, width: size, height: THICK },
    { x: -size / 2, y: 0, width: THICK, height: size },
    { x: size / 2, y: 0, width: THICK, height: size },
  ];
}
