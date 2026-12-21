import type { Context } from 'hono';
import { BuildChatMessage } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { authorize } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ChatJob } from '../app/registry.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGameById } from '../games/authorize.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { gameDrafts } from '../new-game/drafts.js';

// Review administrators may read any game's chat; writing to it still needs edit rights on the game.
export async function authorizedChatJob(c: Context<ApiBindings>, read = false): Promise<ChatJob> {
  const principal = requirePrincipal(c, ['user']);
  const jobId = c.req.param('jobId') ?? '';
  // Every chat message names its job in the contract's form; a chat under any other id could never answer (#3303).
  if (!BuildChatMessage.shape.job_id.safeParse(jobId).success) throw new HttpError(404, 'job_not_found');
  const job = await c.get('deps').registry.chatJobs?.get(jobId);
  if (!job) throw new HttpError(404, 'job_not_found');
  if (read && isReviewAdmin(c.get('deps'), principal)) return job;
  if (principal.capability !== 'creator') throw new HttpError(403, 'forbidden');
  authorizeChatJobAccess(c, job);
  if (!read) requireDraftChatOpen(c.get('deps').db, jobId);
  return job;
}

// Finish leaves the transcript readable for retries, but the plan attached to a game is now frozen.
export function requireDraftChatOpen(db: Db, jobId: string): void {
  if (!jobId.startsWith('draft:')) return;
  const draft = gameDrafts.get(db, jobId.slice('draft:'.length));
  if (!draft || draft.status === 'abandoned') throw new HttpError(404, 'draft_not_found');
  if (draft.gameId !== null || draft.status === 'promoted') throw new HttpError(409, 'draft_already_finished');
}

export function authorizeChatJobAccess(c: Context<ApiBindings>, job: ChatJob): void {
  const principal = requirePrincipal(c, ['user']);
  const game = c
    .get('deps')
    .db.select({ id: schema.games.id })
    .from(schema.games)
    .where(eq(schema.games.id, job.gameId))
    .get();
  if (job.kind === 'scope' && !game) {
    requireAuthorization(
      authorize(actorFromPrincipal(principal), 'game.edit', {
        ownerId: job.ownerId,
      }),
    );
    return;
  }
  authorizedGameById(c, 'game.edit', job.gameId);
}
