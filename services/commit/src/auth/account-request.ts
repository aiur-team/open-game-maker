import { Octokit } from 'octokit';

import { fetchWithTimeout } from '../fetch-timeout.js';
import { withSafeGitHubRequests } from '../github-request.js';
import type { GitHubRequest } from '../types.js';

/** Requests as the person who owns a personal account, with the same limits and safe errors as the App's. */
export function accountRequest(token: string, log: (entry: Record<string, unknown>) => void): GitHubRequest {
  const client = new Octokit({
    auth: token,
    request: { fetch: fetchWithTimeout(fetch) },
    retry: { enabled: false },
    throttle: { enabled: false },
  });
  return withSafeGitHubRequests(client.request.bind(client) as unknown as GitHubRequest, undefined, undefined, log);
}
