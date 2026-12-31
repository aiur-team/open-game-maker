import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import type { requirePrincipal } from '../app/principal.js';
import type { gameDrafts } from '../new-game/drafts.js';

type UserPrincipal = Extract<ReturnType<typeof requirePrincipal>, { kind: 'user' }>;

export function requireOwner(
  draft: ReturnType<typeof gameDrafts.get>,
  principal: UserPrincipal,
): NonNullable<typeof draft> {
  if (!draft) throw new HttpError(404, 'draft_not_found');
  requireAuthorization(
    authorize(actorFromPrincipal(principal), 'job.create', {
      gameId: draft.id,
      ownerId: draft.creatorId,
    }),
  );
  return draft;
}
