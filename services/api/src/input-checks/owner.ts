import type { Context } from 'hono';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

/** The person this instance belongs to, signed in as that person: no role, token or script stands in for them. */
export function isInstanceOwner(c: Context<ApiBindings>): boolean {
  const { instanceOwnerId } = c.get('deps').config;
  const { userId } = requirePrincipal(c, ['user']);
  return instanceOwnerId !== undefined && userId === instanceOwnerId && c.get('agentAuthenticated') === true;
}
