import type { BoundaryCheck } from './boundary/poller.js';
import { GitHubRateLimitError } from './github-request.js';
import type { RepositoryResolver } from './ops/context.js';
import type { GitHubApp, Repository, Visibility } from './types.js';

/*
 * A game's recorded visibility is only what its creator asked for: every game is a folder in the shared instance
 * repository, whose real visibility the operator controls. Private-licensed assets are safe only when the game asks
 * for private AND GitHub reports the repository private right now. Anything else (a public repository, a lookup that
 * fails, an answer that is not clearly private) counts as public, so the stricter public rules apply. Rate limits are
 * rethrown so callers retry instead of refusing on a transient limit. Nothing here changes the repository.
 */
export async function actualVisibility(
  app: GitHubApp,
  repository: { owner: string; name: string },
): Promise<Visibility> {
  try {
    const github = await app.forOwner(repository.owner);
    const response = await github.request<{ private?: unknown; visibility?: unknown }>('GET /repos/{owner}/{repo}', {
      owner: repository.owner,
      repo: repository.name,
    });
    const { private: isPrivate, visibility } = response.data;
    return isPrivate === true && (visibility === undefined || visibility === 'private' || visibility === 'internal')
      ? 'private'
      : 'public';
  } catch (error) {
    if (error instanceof GitHubRateLimitError) throw error;
    return 'public';
  }
}

export async function verifiedRepository<T extends Repository>(app: GitHubApp, repository: T): Promise<T> {
  if (repository.visibility === 'public') return repository;
  return { ...repository, visibility: await actualVisibility(app, repository) };
}

// Every operation resolves its game's repository here, so creation, attachments, merges and releases all see it.
export function verifiedRepositoryResolver(inner: RepositoryResolver, app: GitHubApp): RepositoryResolver {
  return {
    async resolve(gameId) {
      return verifiedRepository(app, await inner.resolve(gameId));
    },
  };
}

// Pull request checks (poller and webhook) get the same verified visibility before the rules run.
export function verifiedBoundaryCheck(check: BoundaryCheck, app: GitHubApp): BoundaryCheck {
  return async (request) => check({ ...request, repository: await verifiedRepository(app, request.repository) });
}
