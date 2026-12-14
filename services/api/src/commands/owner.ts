import type { Context } from 'hono';
import type { Principal } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';

// Command answers can steer an agent and are reserved for the configured instance owner.
export function isCommandOwner(deps: AppDeps, user: Extract<Principal, { kind: 'user' }>): boolean {
  return user.capability === 'creator' && !!deps.config.instanceOwnerId && user.userId === deps.config.instanceOwnerId;
}

export function requireCommandOwner(c: Context<ApiBindings>): void {
  const user = requirePrincipal(c, ['user']);
  if (!isCommandOwner(c.get('deps'), user)) throw new HttpError(403, 'forbidden');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
}
