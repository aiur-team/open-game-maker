import { missingEntry, RepoMoveError } from '@ogm/game-repo-template/release-commit-map';

import { GitHubRequestError } from '../github-request.js';
import type { GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { readGameFolder } from './game-folder.js';

/**
 * A commit the API stored, as the game's current repository names it. `keeps` is set only for a commit from before the
 * game moved to its own repository. That commit has the game's files, but not the ones that make the new repository
 * work (its core, lockfile, checks). `keeps` names those and the project's notes: a change that starts from the old
 * commit leaves them as `main` has them, as it left everything outside the game's folder in the shared repository.
 */
export type StoredCommit = { sha: string; keeps?: (path: string) => boolean };

type CommitData = { message: string; author: { name: string }; parents: { sha: string }[] };

export async function findCommit(
  request: GitHubRequest,
  repository: GameRepository,
  sha: string,
): Promise<CommitData | null> {
  try {
    const { data } = await request<CommitData>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
      ...repository,
      repo: repository.name,
      commit_sha: sha,
    });
    return data;
  } catch (error) {
    if (error instanceof GitHubRequestError && (error.status === 404 || error.status === 422)) return null;
    throw error;
  }
}

/** An offer from a copy without the original's history has another id in each repository. This finds the copy's. */
const offeredRef = (sha: string) => `ogm/offered/${sha}`;

export async function keepOffered(request: GitHubRequest, { owner, name }: GameRepository, sha: string, here: string) {
  try {
    await request('POST /repos/{owner}/{repo}/git/refs', {
      ...{ owner, repo: name, ref: `refs/${offeredRef(sha)}`, sha: here },
    });
  } catch (error) {
    /* The same offer again. */
    if (!(error instanceof GitHubRequestError) || error.status !== 422) throw error;
  }
}

/** The commit of the copy that is `sha` in the original; undefined when the copy has none. */
export async function offeredHere(request: GitHubRequest, copy: GameRepository, sha: string) {
  if (await findCommit(request, copy, sha)) return sha;
  return refAt(request, copy, offeredRef(sha));
}

/** The commit that `ref`, as `heads/main`, points to; undefined when the repository has no such ref. */
export async function refAt(
  request: GitHubRequest,
  { owner, name }: GameRepository,
  ref: string,
): Promise<string | undefined> {
  try {
    const at = { owner, repo: name, ref };
    const { data } = await request<{ object: { sha: string } }>('GET /repos/{owner}/{repo}/git/ref/{ref}', at);
    return data.object.sha;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return undefined;
    throw error;
  }
}

/**
 * Only names a commit. Every read still goes to the repository the game is registered at, so an entry can never open
 * another one.
 */
export async function storedCommit(
  context: OperationContext,
  request: GitHubRequest,
  gameId: string,
  repository: GameRepository,
  sha: string,
): Promise<StoredCommit> {
  const move = context.repoMove?.(gameId, repository);
  if (!move) return { sha };
  const mapped = move.commits[sha];
  if (!mapped) {
    if (await findCommit(request, repository, sha)) return { sha };
    throw missingEntry(move, sha);
  }
  const named = async (entry: string, commit: string) => {
    const found = await findCommit(request, repository, commit);
    if (found) return found;
    throw new RepoMoveError(
      `In ${move.file}, ${entry} names ${commit}, which ${move.newRepo} does not have. Correct the map.`,
    );
  };
  await named(`the entry of ${sha}`, mapped);
  const parent = (await named('setup', move.setup)).parents[0];
  if (!parent)
    throw new RepoMoveError(`In ${move.file}, setup names ${move.setup}, which has no parent. Correct the map.`);
  return { sha: mapped, keeps: await setupPaths(request, repository, parent.sha, move.setup) };
}

/** Folders of the repository, not of the game: checks, the core and the project's notes, which the shared one kept too. */
const REPOSITORY_FOLDERS = ['.aiur/', '.github/', 'docs/', 'vendor/'];

/** The repository's own folders, and what the set-up commit changed. */
async function setupPaths(request: GitHubRequest, repository: GameRepository, before: string, setup: string) {
  const [old, now] = await Promise.all(
    [before, setup].map(async (sha) => {
      const { entries, truncated } = await readGameFolder({ request, repository, sha, gamePath: repository.path });
      if (truncated) throw new Error('game source tree is too large');
      return new Map(entries.map((entry) => [entry.path, `${entry.mode} ${entry.sha}`]));
    }),
  );
  const changed = new Set([...old!.keys(), ...now!.keys()].filter((path) => old!.get(path) !== now!.get(path)));
  return (path: string) => REPOSITORY_FOLDERS.some((folder) => path.startsWith(folder)) || changed.has(path);
}
