import { z } from 'zod';

import { envelope } from './bridge-envelope.js';

/** What a game says about the screen it shows. */
export const gamePlayState = [
  /** Hides the host Pause control while false (the game shows its own menu); a reload or exit shows it again. */
  envelope('host.pause.visible', z.looseObject({ visible: z.boolean() })),
  /** Whether a game is going on; false on the title and the menus before one. Unsaid counts as in play. */
  envelope('host.inPlay', z.looseObject({ inPlay: z.boolean() })),
] as const;
