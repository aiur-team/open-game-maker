import type { VoiceTarget } from '@ogm/contracts';
import { loadEnv } from '@ogm/config';
import { schema, type Db } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { roleForEmail } from '../auth/allow-list.js';
import { normalizeEmail, parseEmailList } from '../auth/access.js';
import { userOwnsCommands } from '../commands/owner.js';
import { getGameAccess, isOwner, ownerFor } from '../games/games.js';
import { userHasOwnerRights } from '../games/review-admin.js';
import { gameDrafts } from '../new-game/drafts.js';
import { hasConversationBranch } from '../game-conversation/branch.js';

// The host can keep a token open after the user's role or game access changes. Resolve both anew
// for every callback and briefing; the creator id in the target is an identity, not authority.
// Two targets have no game: a core ticket is for those who may answer its Commands, the Executor thread for the instance
// owner (`instanceOwnerId`) alone.
export function voiceActor(db: Db, target: VoiceTarget, instanceOwnerId?: string): Actor | null {
  const user = db.select().from(schema.user).where(eq(schema.user.id, target.creator_id)).get();
  if (!user) return null;
  const role = roleForEmail(db, user.email);
  if (!role || role === 'player' || role === 'qa') return null;
  const env = loadEnv('api', { OGM_MAINTAINER_EMAILS: { kind: 'string', required: false } });
  const platformRole =
    role === 'admin'
      ? 'admin'
      : parseEmailList(env.OGM_MAINTAINER_EMAILS).has(normalizeEmail(user.email))
        ? 'maintainer'
        : 'none';
  const actor: Actor = {
    userId: user.id,
    capability: 'creator',
    platformRole,
  };
  if (target.kind === 'executor') return instanceOwnerId && user.id === instanceOwnerId ? actor : null;
  if (target.kind === 'ticket' && target.game_id === 'core')
    return userOwnsCommands(db, user.id, instanceOwnerId) ? actor : null;
  if (target.kind === 'scope') {
    const draft = gameDrafts.get(db, target.session_id);
    if (draft?.id === target.game_id) {
      return draft.gameId === null &&
        ['open', 'agreed'].includes(draft.status) &&
        authorize(actor, 'game.edit', { ownerId: draft.creatorId }).ok
        ? actor
        : null;
    }
  }
  const game = db.select().from(schema.games).where(eq(schema.games.id, target.game_id)).get();
  if (!game || (game.delistedAt !== null && !isOwner(db, game, user.id) && platformRole === 'none')) return null;
  if (target.kind === 'game_conversation') {
    if (!userHasOwnerRights(db, game, user.id) || !hasConversationBranch(db, game.id, target.branch_id)) return null;
  }
  return authorize(actor, 'game.edit', {
    ownerId: ownerFor(db, game, user.id),
    gameAccess: getGameAccess(db, game.id, user.id),
  }).ok
    ? actor
    : null;
}
