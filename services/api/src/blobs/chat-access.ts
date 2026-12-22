import type { BlobHash } from '@ogm/blob-store';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { requirePrincipal } from '../app/principal.js';
import { authorizeChatJobAccess } from '../build-chat/authorization.js';
import { isCurrentGameEditor } from '../games/authorize.js';
import { isReviewAdmin } from '../games/review-admin.js';

/** Resolve the current job rights for stored chat media on every request. */
export async function isChatBlobAllowed(c: Context<ApiBindings>, hash: BlobHash): Promise<boolean> {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  // An image attached in a private game chat (#2973): only its sender sees it, while they may still edit the game.
  const { gameConversationUploads: uploads, games } = schema;
  const uploadedTo = deps.db
    .select({ game: games })
    .from(uploads)
    .innerJoin(games, eq(games.id, uploads.gameId))
    .where(and(eq(uploads.blobHash, hash), eq(uploads.userId, principal.userId)))
    .all();
  if (uploadedTo.some(({ game }) => isCurrentGameEditor(deps, game, principal))) return true;
  const matches = deps.sqlite
    .prepare(
      `
    SELECT job_id AS jobId FROM build_chat_messages WHERE media_hash = ? OR poster_hash = ?
    UNION SELECT job_id AS jobId FROM build_chat_attachments WHERE blob_hash = ?
  `,
    )
    .all(hash, hash, hash) as { jobId: string }[];
  for (const { jobId } of matches) {
    const job = await deps.registry.chatJobs?.get(jobId);
    if (!job) continue;
    if (isReviewAdmin(deps, principal)) return true;
    if (principal.capability !== 'creator') continue;
    try {
      authorizeChatJobAccess(c, job);
      return true;
    } catch {
      // A denied or missing job must not grant access through its hash.
    }
  }
  return false;
}
