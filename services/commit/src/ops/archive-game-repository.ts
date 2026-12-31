import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { isMarked, readRepository } from './marked-repository.js';
import type { ExtractCommitOp } from './operation-types.js';

/** A deleted game's repository is archived, never removed. A shared, imported or hand-made one is left alone. */
export async function archiveGameRepository(
  op: ExtractCommitOp<'archive_game_repository'>,
  context: OperationContext,
): Promise<CommitResult> {
  const { owner, name, path } = await context.repos.resolve(op.gameId);
  if (path !== ROOT_GAME_PATH) return { ok: true, sha: 'unmarked' };
  const { request } = await context.app.forOwner(owner);
  const remote = await readRepository(request, owner, name);
  if (!remote || !isMarked(remote, owner, name, op.gameId)) return { ok: true, sha: 'unmarked' };
  await request('PATCH /repos/{owner}/{repo}', { owner, repo: name, archived: op.archived });
  return { ok: true, sha: op.archived ? 'archived' : 'active' };
}
