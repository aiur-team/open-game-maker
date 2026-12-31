import type { CommitPlace } from '@ogm/contracts';

import { GitHubRequestError } from '../github-request.js';
import type { GameRepository, GitHubRequest } from '../types.js';

/** Whether `later` holds `earlier`; undefined when the repository does not know one of them. */
export async function holds(request: GitHubRequest, repository: GameRepository, earlier: string, later: string) {
  try {
    const { data } = await request<{ status: string }>('GET /repos/{owner}/{repo}/compare/{basehead}', {
      ...{ owner: repository.owner, repo: repository.name, per_page: 1 },
      basehead: `${earlier}...${later}`,
    });
    return data.status === 'ahead' || data.status === 'identical';
  } catch (error) {
    if (error instanceof GitHubRequestError && (error.status === 404 || error.status === 422)) return undefined;
    throw error;
  }
}

/** Whether a commit is on the game's main, and whether it is one that holds `after` (#4698). */
export async function commitPlace(
  request: GitHubRequest,
  repository: GameRepository,
  sha: string,
  after?: string,
): Promise<CommitPlace> {
  if (!(await holds(request, repository, sha, 'main'))) return { onMain: false, after: false };
  return { onMain: true, after: after === undefined || (await holds(request, repository, after, sha)) !== false };
}
