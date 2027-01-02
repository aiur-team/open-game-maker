import type { GameManifest } from '@ogm/contracts';

import { manifest as starter } from '../../../templates/game-2d/src/manifest.js';

declare const __DIMENSION__: '2d' | '3d';

/**
 * The 2D starter's own settings and controls. Only the id, the title and one word differ: the editor reads `dimension`
 * as "which way is up". A level seen from the side needs '2d', also when three.js draws it; '3d' is built to compare.
 */
export const manifest: GameManifest = {
  ...starter,
  id: 'proof-2d-on-3d',
  title: '2D level on the 3D foundation',
  dimension: __DIMENSION__,
};
