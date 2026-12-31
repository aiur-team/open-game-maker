import type { Context } from 'hono';
import type { Principal } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { hasOwnerRights } from '../games/review-admin.js';
import { isAppDecision } from '../job-commands/app-owned.js';

// Command answers can steer an agent and are reserved for the configured instance owner.
export function isCommandOwner(deps: AppDeps, user: Extract<Principal, { kind: 'user' }>): boolean {
  return user.capability === 'creator' && !!deps.config.instanceOwnerId && user.userId === deps.config.instanceOwnerId;
}

function expectedUser(c: Context<ApiBindings>): Extract<Principal, { kind: 'user' }> {
  const user = requirePrincipal(c, ['user']);
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== user.userId)
    throw new HttpError(409, 'command_account_changed');
  c.header('Cache-Control', 'private, no-store');
  return user;
}

export function requireCommandOwner(c: Context<ApiBindings>): Extract<Principal, { kind: 'user' }> {
  const user = expectedUser(c);
  if (!isCommandOwner(c.get('deps'), user)) throw new HttpError(403, 'forbidden');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
  return user;
}

/** The game whose review card the caller may answer: its owner, an administrator, or an agent of either. */
export function requireReviewOwner(c: Context<ApiBindings>): GameRow {
  const user = expectedUser(c);
  const game = authorizedCreatorReviewGame(c);
  if (!hasOwnerRights(c.get('deps'), game, user)) throw new HttpError(403, 'forbidden');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
  return game;
}

/** Who may answer a Command: a question the app keeps itself takes #4914's rule (`requireReviewOwner`); aiur's keep the
 * instance owner until #4915 moves them too. */
export function requireAnswerer(c: Context<ApiBindings>, decisionId: string): GameRow {
  if (isAppDecision(decisionId)) return requireReviewOwner(c);
  requireCommandOwner(c);
  return authorizedCreatorReviewGame(c);
}
