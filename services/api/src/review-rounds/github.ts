import { requiresRealPathProof } from '@ogm/contracts';

export const reviewRepoPath = (repo: string) => `/repos/${repo.split('/').map(encodeURIComponent).join('/')}`;

/** `denied`: GitHub refuses this identity the resource or hides it. A rate limit is also a 403, and passes by itself. */
export class ReviewGitHubError extends Error {
  readonly denied: boolean;
  constructor({ status, headers }: Response, body: string) {
    super(`github_review_http_${status}`);
    const limited =
      headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after') || /rate limit/iu.test(body);
    this.denied = status === 404 || (status === 403 && !limited);
  }
}

export function createReviewGitHubRequest(token: string, fetchImpl: typeof fetch, timeoutMs = 15_000) {
  return async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `token ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new ReviewGitHubError(response, await response.text().catch(() => ''));
    return response.status === 204 ? null : ((await response.json()) as unknown);
  };
}

export function createReviewProofReader(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
  const request = createReviewGitHubRequest(token, fetchImpl);
  return async (repo: string, ticket: string): Promise<boolean> => {
    if (!/^[1-9]\d{0,15}$/u.test(ticket)) throw new Error('invalid_ticket');
    const value = await request('GET', `${reviewRepoPath(repo)}/issues/${ticket}`);
    if (!value || typeof value !== 'object' || 'pull_request' in value || !('body' in value))
      throw new Error('github_review_invalid_response');
    if (value.body === null) return false;
    if (typeof value.body !== 'string') throw new Error('github_review_invalid_response');
    return requiresRealPathProof(value.body);
  };
}

/** Whether this identity can read a repository's issues. False only when GitHub refuses it; any other failure throws. */
export function createReviewRepoReader(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
  // A registration or a play waits for this answer, and `gm` waits 20 s for either.
  const request = createReviewGitHubRequest(token, fetchImpl, 4_000);
  return async (repo: string): Promise<boolean> => {
    try {
      await request('GET', `${reviewRepoPath(repo)}/issues?per_page=1`);
      return true;
    } catch (error) {
      if (error instanceof ReviewGitHubError && error.denied) return false;
      throw error;
    }
  };
}

/** Whether the account behind `token` may push to a repository. False only when GitHub says so; else it throws. */
export function createWriteAccessReader(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
  const request = createReviewGitHubRequest(token, fetchImpl, 4_000);
  return async (repo: string): Promise<boolean> => {
    try {
      const found = (await request('GET', reviewRepoPath(repo))) as { permissions?: { push?: unknown } } | null;
      if (typeof found?.permissions?.push !== 'boolean') throw new Error('github_repository_invalid_response');
      return found.permissions.push;
    } catch (error) {
      if (error instanceof ReviewGitHubError && error.denied) return false;
      throw error;
    }
  };
}

/** Accepts the invitation that the account behind `token` has to this repository, and no other. False when it has none. */
export function createInvitationAccepter(token: string, fetchImpl: typeof fetch = globalThis.fetch) {
  const request = createReviewGitHubRequest(token, fetchImpl, 4_000);
  return async (repo: string): Promise<boolean> => {
    for (let page = 1; page <= 5; page += 1) {
      const invitations = (await request('GET', `/user/repository_invitations?per_page=100&page=${page}`)) as {
        id: number;
        expired?: boolean;
        repository?: { full_name?: string };
      }[];
      const mine = invitations.find(
        ({ expired, repository }) => !expired && repository?.full_name?.toLowerCase() === repo.toLowerCase(),
      );
      if (mine) {
        await request('PATCH', `/user/repository_invitations/${mine.id}`);
        return true;
      }
      if (invitations.length < 100) return false;
    }
    return false;
  };
}
