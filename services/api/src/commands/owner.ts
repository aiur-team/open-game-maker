import type { Context } from 'hono';
import type { Principal } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { authorizedCreatorReviewGame } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { hasOwnerRights, userHasOwnerRights } from '../games/review-admin.js';
import { isAppDecision } from '../job-commands/app-owned.js';

/** Nobody's id, so an instance without an owner still has its administrators. */
const instance = (ownerId: string | undefined) => ({ id: '', ownerId: ownerId ?? '' });

/**
 * Who reads and answers Commands, the inbox and the task list: the instance owner and every administrator alike (#4915).
 * An answer can steer an agent, so makers, players and the QA administrator, who only looks, never count.
 */
export function isCommandOwner(deps: AppDeps, user: Extract<Principal, { kind: 'user' }>): boolean {
  return user.capability === 'creator' && hasOwnerRights(deps, instance(deps.config.instanceOwnerId), user);
}

/** The same rule for a stored account id, such as a voice session's, read from the allow list as it stands now. */
export const userOwnsCommands = (db: Db, userId: string, instanceOwnerId: string | undefined): boolean =>
  userHasOwnerRights(db, instance(instanceOwnerId), userId);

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

/** The instance owner alone: the Executor's thread is their own conversation with their operator. */
export function requireInstanceOwner(c: Context<ApiBindings>): string {
  const { userId } = expectedUser(c);
  if (userId !== c.get('deps').config.instanceOwnerId) throw new HttpError(403, 'forbidden');
  return requireCommandOwner(c).userId;
}

/** The game whose review card the caller may answer: its owner, an administrator, or an agent of either. */
export function requireReviewOwner(c: Context<ApiBindings>): GameRow {
  const user = expectedUser(c);
  const game = authorizedCreatorReviewGame(c);
  if (!hasOwnerRights(c.get('deps'), game, user)) throw new HttpError(403, 'forbidden');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
  return game;
}

/** Who may answer a Command: a question the app keeps itself takes #4914's rule (`requireReviewOwner`); aiur's
 * are for the instance owner and administrators. */
export function requireAnswerer(c: Context<ApiBindings>, decisionId: string): GameRow {
  if (isAppDecision(decisionId)) return requireReviewOwner(c);
  requireCommandOwner(c);
  return authorizedCreatorReviewGame(c);
}
