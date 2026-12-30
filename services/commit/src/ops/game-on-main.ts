import { createHash } from 'node:crypto';

import { gameSourcePrefix } from '@ogm/contracts';

import type { GameRepository, GitHubRequest } from '../types.js';
import { readGameFolder } from './game-folder.js';
import { isSavedBesideDesign } from './metadata-folder.js';
import type { StoredCommit } from './stored-commit.js';

/** Whether `main` still has the game as it was built from `source`, or already has exactly this fold of it. */
export async function gameOnMain(
  request: GitHubRequest,
  repository: GameRepository,
  source: StoredCommit,
  main: string,
  desired: { path: string; content: string }[],
): Promise<'built' | 'folded' | 'changed' | 'too large'> {
  const folder = repository.path;
  const [built, current] = await Promise.all(
    [source.sha, main].map((sha) => readGameFolder({ request, repository, sha, gamePath: folder })),
  );
  if (built!.truncated || current!.truncated) return 'too large';
  const own = ({ entries }: typeof built & object) =>
    new Map(
      entries
        .filter(({ path }) => !source.keeps?.(path) && !isSavedBesideDesign(path))
        .map(({ path, mode, sha }) => [path, `${mode} ${sha}`]),
    );
  const [expected, found] = [own(built!), own(current!)];
  const matches = () =>
    found.size === expected.size && [...found].every(([path, entry]) => expected.get(path) === entry);
  if (matches()) return 'built';
  // A ref update can succeed even when its response is lost. Recognize only the exact intended fold,
  // and require every other game file to remain unchanged before reusing that commit.
  for (const file of desired) {
    const bytes = Buffer.from(file.content);
    const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    expected.set(file.path.slice(gameSourcePrefix(folder).length), `100644 ${sha}`);
  }
  return matches() ? 'folded' : 'changed';
}
