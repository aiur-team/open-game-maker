import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createGameRepository } from './create-game-repository.js';
import { createGame } from './create-game.js';
import { readForkSource } from './fork-source.js';
import type { ExtractCommitOp } from './operation-types.js';

type CreateOp = ExtractCommitOp<'create_game'>;

/** A fork goes where its original can be built: a folder of the shared repository, or a repository of its own (#4714). */
export async function forkGame(
  op: CreateOp,
  from: NonNullable<CreateOp['from']>,
  context: OperationContext,
): Promise<CommitResult> {
  const source = await readForkSource(from, context);
  if ('ok' in source) return source;
  return source.ownRepository ? createGameRepository(op, context, source) : createGame(op, context);
}
