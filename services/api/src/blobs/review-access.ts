import type { BlobHash } from '@ogm/blob-store';
import type { Context } from 'hono';

import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { authorizedGameById, isCurrentGameEditor } from '../games/authorize.js';
import { findGame } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { requireCommandOwner } from '../commands/owner.js';

function canReviewGame(c: Context<ApiBindings>, gameId: string): boolean {
  const principal = requirePrincipal(c, ['user']);
  const deps = c.get('deps');
  try {
    const game = findGame(deps.db, gameId);
    if (isReviewAdmin(deps, principal)) return true;
    if (principal.platformRole === 'qa' && game.delistedAt === null) return true;
    authorizedGameById(c, 'game.edit', gameId);
    return isCurrentGameEditor(deps, game, principal);
  } catch {
    return false;
  }
}

/** A hash is readable only when it is visible media in a game review the user can access. */
export function isReviewBlobAllowed(c: Context<ApiBindings>, hash: BlobHash): boolean {
  const deps = c.get('deps');
  const rows = deps.sqlite
    .prepare(
      `
    SELECT DISTINCT r.game_id AS gameId FROM review_rounds r, json_each(r.media) m
    WHERE json_extract(CASE WHEN json_valid(m.value) THEN m.value ELSE '{}' END, '$.ref') = ?
      AND (json_extract(CASE WHEN json_valid(m.value) THEN m.value ELSE '{}' END, '$.kind') IN ('still', 'clip') OR
        (json_extract(CASE WHEN json_valid(m.value) THEN m.value ELSE '{}' END, '$.kind') = 'audio' AND r.audio_verified = 1 AND r.category = 'sound' AND r.phase = 'mock'))
      AND (r.category <> 'gameplay' OR EXISTS (
        SELECT 1 FROM json_each(r.media) b WHERE json_extract(CASE WHEN json_valid(b.value) THEN b.value ELSE '{}' END, '$.kind') = 'build'
      ))
  `,
    )
    .all(hash) as { gameId: string }[];
  for (const { gameId } of rows) {
    if (canReviewGame(c, gameId)) return true;
  }
  const mapped = deps.sqlite
    .prepare('SELECT value AS scope FROM app_meta WHERE key LIKE ?')
    .all(`review-blob:${hash}:%`) as { scope: string }[];
  for (const { scope } of mapped) {
    if (scope === 'core') {
      try {
        requireCommandOwner(c);
        return true;
      } catch {
        continue;
      }
    }
    if (scope.startsWith('game:') && canReviewGame(c, scope.slice(5))) return true;
  }
  return false;
}
