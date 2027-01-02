import type { createAppAuth } from '@octokit/auth-app';
import { Octokit } from 'octokit';

import { withAbort } from '../abort.js';
import type { GitHubRequest } from '../types.js';

type CachedToken = {
  token: string;
  mintedAt: number;
  expiresAt: number;
  /** The repositories GitHub answered for with this token, so a 404 there means the thing asked for. */
  seen: Set<string>;
};

/** A repository that stays out of reach asks for at most one new token in this time. */
const RENEW_AFTER_MS = 30_000;

function isOutOfReach(error: unknown, seen: boolean): boolean {
  const { status, message } = error as { status?: unknown; message?: unknown };
  if (status === 404) return !seen;
  return status === 403 && /^Resource not accessible by integration/u.test(String(message));
}

/** Requests made as one installation of the App, on a token that is kept until shortly before it expires. */
export function installationRequests(options: {
  auth: ReturnType<typeof createAppAuth>;
  fetch: typeof globalThis.fetch;
  now: () => number;
}) {
  const { auth, fetch, now } = options;
  const tokens = new Map<number, CachedToken>();

  async function tokenFor(installationId: number, signal?: AbortSignal, outdated?: CachedToken): Promise<CachedToken> {
    signal?.throwIfAborted();
    const cached = tokens.get(installationId);
    if (cached !== undefined && cached !== outdated && cached.expiresAt - now() > 5 * 60_000) return cached;
    // Octokit shares in-flight installation mints across callers. Keep their transport independently
    // bounded, and let each caller stop waiting without aborting another operation's mint.
    const authentication = await withAbort(
      auth({
        type: 'installation',
        installationId,
        refresh: cached !== undefined,
      }),
      signal,
    );
    const minted: CachedToken = {
      token: authentication.token,
      mintedAt: now(),
      expiresAt: Date.parse(authentication.expiresAt),
      seen: new Set(),
    };
    tokens.set(installationId, minted);
    return minted;
  }

  /*
   * A token reaches the repositories the App had when it was minted. One the owner added since reads as missing, or as
   * read-only when it is public, until the token expires an hour later. So the first such answer for a repository asks
   * for a new token and repeats the request, which GitHub had refused as a whole (#3876). So does a refusal for a right
   * the owner gave the App since, such as making repositories (#5161).
   */
  const requests = async (installationId: number, signal?: AbortSignal): Promise<GitHubRequest> => {
    const clientFor = (token: CachedToken) => {
      const client = new Octokit({
        auth: token.token,
        request: { fetch },
        retry: { enabled: false },
        throttle: { enabled: false },
      });
      return { token, request: client.request.bind(client) as unknown as GitHubRequest };
    };
    let current = clientFor(await tokenFor(installationId, signal));
    return async <T>(route: string, parameters: Record<string, unknown> = {}) => {
      const used = current;
      const { owner, repo } = parameters;
      const repository =
        typeof owner === 'string' && typeof repo === 'string' ? `${owner}/${repo}`.toLowerCase() : null;
      try {
        const response = await used.request<T>(route, parameters);
        if (repository !== null) used.token.seen.add(repository);
        return response;
      } catch (error) {
        if (!isOutOfReach(error, repository === null || used.token.seen.has(repository))) throw error;
        if (now() - used.token.mintedAt < RENEW_AFTER_MS) throw error;
        const caller = (parameters.request as { signal?: AbortSignal } | undefined)?.signal;
        const token = await tokenFor(installationId, caller, used.token).catch(() => undefined);
        if (token === undefined) throw error;
        current = clientFor(token);
        return current.request<T>(route, parameters);
      }
    };
  };
  return { requests, token: async (installationId: number) => (await tokenFor(installationId)).token };
}
