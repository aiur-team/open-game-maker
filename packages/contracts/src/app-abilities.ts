import { z } from 'zod';

import { APP_ABILITIES, type AppAbility } from './app-abilities-list.js';

export { APP_ABILITIES, type AppAbility };

export const appAbilitySchema = z.enum(APP_ABILITIES);

/** App abilities a game requires before a build can publish to players. */
export const gameAppAbilitiesSchema = z
  .array(appAbilitySchema)
  .max(APP_ABILITIES.length)
  .refine((abilities) => new Set(abilities).size === abilities.length, 'App abilities must be unique');
