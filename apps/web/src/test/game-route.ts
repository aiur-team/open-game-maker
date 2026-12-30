import { beforeAll } from 'vitest';

import { route } from '../routes/game/route';
import { loadScreens } from './load-screens';

/** The game's route, with its screen there from the start of the file's tests. */
export const gameRoute = route;
beforeAll(() => loadScreens(route));
