import { EditorSavePath, type EditorSaveFile } from '@ogm/contracts';

import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createGameRepository, mayCreateRepository } from './create-game-repository.js';
import { createGame } from './create-game.js';
import { readForkSource, type ForkSource } from './fork-source.js';
import { readText } from './git-data.js';
import type { ExtractCommitOp } from './operation-types.js';

type CreateOp = ExtractCommitOp<'create_game'>;

/** What the original's makers saved in its editor, for the studio to start the copy with. */
async function editorSaves({ repository, entries }: ForkSource, context: OperationContext): Promise<EditorSaveFile[]> {
  const { request } = await context.app.forOwner(repository.owner);
  const folder = entries.some(({ path }) => path === 'ogm/gm.manifest.json') ? 'ogm/' : '';
  const saves: EditorSaveFile[] = [];
  for (const { path, sha, type, mode } of entries) {
    const name = path.slice(folder.length);
    if (type !== 'blob' || mode === '120000' || !path.startsWith(folder) || !EditorSavePath.safeParse(name).success)
      continue;
    saves.push({ path: name, content: await readText(request, repository, sha) });
  }
  return saves;
}

/** Whether a copy of this release has a place: a folder beside the other games, or a repository the studio may make. */
export async function hasPlaceForCopy(
  from: { gameId: string; sha: string },
  owner: string,
  context: OperationContext,
): Promise<boolean> {
  if (await mayCreateRepository(owner, context)) return true;
  const source = await readForkSource({ ...from, copyAllowed: true }, context);
  if ('ok' in source) throw new Error('the release cannot be read');
  return !source.ownRepository;
}

/** A fork goes where its original can be built: a folder of the shared repository, or a repository of its own (#4714). */
export async function forkGame(
  op: CreateOp,
  from: NonNullable<CreateOp['from']>,
  context: OperationContext,
): Promise<CommitResult> {
  const source = await readForkSource(from, context);
  if ('ok' in source) return source;
  const saves = await editorSaves(source, context);
  const result = await (source.ownRepository ? createGameRepository(op, context, source) : createGame(op, context));
  return result.ok && saves.length ? { ...result, saves } : result;
}
