import { holds } from '../source/commit-place.js';
import type { GameRepository, GitHubRequest } from '../types.js';

/** Those of the commits that `base` doesn't hold yet. One that the repository lacks is left out. */
export async function mergedCommits(
  request: GitHubRequest,
  repository: GameRepository,
  base: string,
  commits: readonly string[] = [],
): Promise<string[]> {
  const news: string[] = [];
  for (const sha of new Set(commits)) if ((await holds(request, repository, sha, base)) === false) news.push(sha);
  return news;
}
