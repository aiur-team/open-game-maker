import type { BlobHash } from '@ogm/blob-store';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { requirePrincipal } from '../app/principal.js';
import { authorizeChatJobAccess } from '../build-chat/authorization.js';
import { isReviewAdmin } from '../games/review-admin.js';

/** Resolve the current job rights for stored chat media on every request. */
export async function isChatBlobAllowed(c: Context<ApiBindings>, hash: BlobHash): Promise<boolean> {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  // An image the owner attached in their private game chat (#2973): only they see it, while the game is still theirs.
  const ownUpload = deps.sqlite
    .prepare(
      `SELECT 1 FROM game_conversation_uploads u JOIN games g ON g.id = u.game_id
       WHERE u.blob_hash = ? AND u.user_id = ? AND g.owner_id = ? LIMIT 1`,
    )
    .get(hash, principal.userId, principal.userId);
  if (ownUpload) return true;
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
