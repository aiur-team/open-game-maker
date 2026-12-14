import type { Principal } from '@ogm/contracts';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';

export function requireAnalyticsAdmin(principal: Extract<Principal, { kind: 'user' }>): void {
  requireAuthorization(authorize(actorFromPrincipal(principal), 'admin.analytics.read'));
}
