import type { Context } from 'hono';

import { authorize, type Action, type Actor } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';

// Without an ownerId, game.delist requires platform oversight.
export function admin(c: Context<ApiBindings>, action: Action): Actor {
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  requireAuthorization(authorize(actor, action));
  // The browser's session state can lag behind the credentials sent with this request.
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== actor.userId) {
    throw new HttpError(409, 'admin_account_changed');
  }
  return actor;
}
