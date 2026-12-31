import type { OperationContext } from './ops/context.js';
import type { CommitOp, CommitResult } from './types.js';

export function gameIdOf(op: CommitOp): string {
  if (op.kind === 'file_issue') return op.gameId ?? 'platform';
  return op.gameId;
}

/** The repository an operation is about; a create that made one names it in its result. */
export async function repoNameFor(op: CommitOp, context: OperationContext, result?: CommitResult): Promise<string> {
  if (result?.ok === true && result.repository) return `${result.repository.owner}/${result.repository.name}`;
  if (op.kind === 'file_issue' && op.gameId === undefined) {
    return `${context.platformIssueRepo.owner}/${context.platformIssueRepo.name}`;
  }
  const repo = await context.repos.resolve(gameIdOf(op));
  return `${repo.owner}/${repo.name}`;
}
