import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { z } from 'zod';

const commit = z.string().regex(/^[a-f0-9]{40}$/u);
const repository = z
  .string()
  .regex(/^[^/\s]+\/[^/\s]+$/u)
  .transform((name) => name.toLowerCase());

/** The host's map is missing an entry or unusable. The message says what the operator has to do. */
export class RepoMoveError extends Error {
  override name = 'RepoMoveError';
}

/** One moved game: rewriting its history changed every commit id, while the database keeps the released ones. */
export const RepoMoveSchema = z
  .object({
    oldRepo: repository,
    newRepo: repository,
    /** Released commit of the old repo → the last commit up to it that touched the game, as the new repo names it. */
    commits: z.record(commit, commit),
    /** The new repo's commit that added the files the shared repo used to provide. No mapped commit has them. */
    setup: commit,
  })
  .strict()
  .refine(({ oldRepo, newRepo }) => oldRepo !== newRepo);

/** `file` names the map in messages; the commit service's reach the app, so it never holds the host's own path. */
export type RepoMove = z.infer<typeof RepoMoveSchema> & { file: string };

export const repoMovesDirectory = (home: string) => join(home, '.config', 'ogm', 'repo-moves');

function readMove(home: string, name: string): RepoMove | null {
  const file = join(repoMovesDirectory('~'), name);
  let text: string;
  try {
    text = readFileSync(join(repoMovesDirectory(home), name), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new RepoMoveError(`Cannot read the release commit map ${file}: ${(error as NodeJS.ErrnoException).code}`);
  }
  try {
    return { ...RepoMoveSchema.parse(JSON.parse(text)), file };
  } catch {
    throw new RepoMoveError(
      `The release commit map ${file} is broken. It needs oldRepo, newRepo, setup and commits (old commit → new commit); write it again with \`gm games split\`.`,
    );
  }
}

/** The map to use for a game registered at `repo`; null when it never moved, or is registered at its old repo again. */
export function readRepoMove(home: string, gameId: string, repo: { owner: string; name: string }): RepoMove | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(gameId)) throw new RepoMoveError(`Invalid game id: ${gameId}`);
  const move = readMove(home, `${gameId}.json`);
  const current = `${repo.owner}/${repo.name}`.toLowerCase();
  if (!move || current === move.oldRepo) return null;
  if (current !== move.newRepo)
    throw new RepoMoveError(
      `The release commit map ${move.file} is for ${move.newRepo}, but the game is registered at ${current}. If the repository was renamed, change newRepo in that file; otherwise correct the registration.`,
    );
  return move;
}

/** The builder hook knows its checkout, not the game id. A moved game has its repository to itself, so that names it. */
export function findRepoMove(home: string, origin: string): RepoMove | null {
  const current = githubCheckoutRepository(origin);
  let files: string[];
  try {
    files = readdirSync(repoMovesDirectory(home)).filter((name) => name.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const broken: string[] = [];
  for (const name of files) {
    let move: RepoMove | null;
    try {
      move = readMove(home, name);
    } catch (error) {
      broken.push((error as Error).message);
      continue;
    }
    if (move && move.newRepo === current) return move;
  }
  /* Another game's broken file must not stop this one; if it is this game's, its release will not resolve. */
  for (const message of broken) process.stderr.write(`${message}\n`);
  return null;
}

/** A stored commit as the game's current repository names it. */
export function movedCommit<T extends string | null>(move: RepoMove | null | undefined, sha: T): T | string {
  return (sha && move?.commits[sha]) || sha;
}

export const missingEntry = (move: RepoMove, sha: string) =>
  new RepoMoveError(
    `This game moved from ${move.oldRepo} to ${move.newRepo}, and its released commit ${sha} is not in ${move.file}. If that release was made before the move, write the map again with \`gm games split\`, or add "${sha}" to its commits with the last commit of the new repository that the release contained. If it was made after the move, fetch the commit and check its release tag.`,
  );
