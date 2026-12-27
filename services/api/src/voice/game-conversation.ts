import type { Principal, VoiceTarget } from '@ogm/contracts';
import type { Context } from 'hono';

import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { hasConversationBranch } from '../game-conversation/branch.js';
import { authorizedGameById, isCurrentGameEditor } from '../games/authorize.js';
import { hasOwnerRights } from '../games/review-admin.js';

export function authorizeConversationVoice(
  c: Context<ApiBindings>,
  principal: Extract<Principal, { kind: 'user' }>,
  target: Extract<VoiceTarget, { kind: 'game_conversation' }>,
): void {
  c.header('Cache-Control', 'private, no-store');
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== principal.userId)
    throw new HttpError(409, 'conversation_account_changed');
  if (target.creator_id !== principal.userId) throw new HttpError(403, 'not_target_creator');
  const deps = c.get('deps');
  const game = authorizedGameById(c, 'game.edit', target.game_id);
  if (!deps.config.gameConversationEnabled || !deps.gameConversation)
    throw new HttpError(503, 'conversation_unavailable');
  if (!isCurrentGameEditor(deps, game, principal)) throw new HttpError(403, 'forbidden');
  if (!hasConversationBranch(deps.db, game.id, target.branch_id)) throw new HttpError(404, 'branch_not_found');
  if (!hasOwnerRights(deps, game, principal)) throw new HttpError(403, 'conversation_owner_only');
  if (!c.get('agentAuthenticated')) throw new HttpError(401, 'fresh_sign_in_required');
}

// These calls send speech through the signed-in browser's game conversation route. The host cannot admit work,
// write chat rows or answer Commands on their behalf through the legacy callbacks.
export function rejectConversationCallback(target: VoiceTarget): void {
  if (target.kind === 'game_conversation') throw new HttpError(409, 'voice_target_uses_browser');
}
