import { GitHubRequestError } from '../github-request.js';
import type { GitHubRequest } from '../types.js';

export type RemoteRepository = {
  id: number;
  full_name: string;
  private: boolean;
  fork: boolean;
  description: string | null;
  default_branch: string;
};

/** The description of a repository New Game made. The service changes no repository that says anything else. */
export const repositoryMarker = (gameId: string): string => `Open Game Maker game ${gameId}`;

/** The repository at this name, or undefined when GitHub shows none. */
export async function readRepository(
  request: GitHubRequest,
  owner: string,
  name: string,
): Promise<RemoteRepository | undefined> {
  try {
    return (await request<RemoteRepository>('GET /repos/{owner}/{repo}', { owner, repo: name })).data;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return undefined;
    throw error;
  }
}

/** GitHub also answers an old name with the repository that moved away from it, so the name has to match too. */
export function isMarked(remote: RemoteRepository, owner: string, name: string, gameId: string): boolean {
  return (
    remote.full_name.toLowerCase() === `${owner}/${name}`.toLowerCase() &&
    remote.description === repositoryMarker(gameId)
  );
}
