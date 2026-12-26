import type { AppDeps } from './types.js';

/** Where the commit service listens and the token it takes; null where it is not configured, as in the prod role. */
export function commitService(deps: Pick<AppDeps, 'config'>): { baseUrl: string; token: string } | null {
  const { commitInternalUrl, commitServiceToken } = deps.config;
  if (!commitInternalUrl || !commitServiceToken) return null;
  return { baseUrl: commitInternalUrl.replace(/\/$/u, ''), token: commitServiceToken };
}
