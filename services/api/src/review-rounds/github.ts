import { requiresRealPathProof } from '@ogm/contracts';

export const reviewRepoPath = (repo: string) => `/repos/${repo.split('/').map(encodeURIComponent).join('/')}`;

export function createReviewGitHubRequest(token: string, fetchImpl: typeof fetch) {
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
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`github_review_http_${response.status}`);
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
