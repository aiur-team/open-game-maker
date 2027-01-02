import { passkeyClient } from '@better-auth/passkey/client';
import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, magicLinkClient } from 'better-auth/client/plugins';

import { resetChatAssetDrafts } from '../../features/build-chat/asset-draft';
import { forgetUnsavedEdits } from '../unsaved-edits';
import { endUnfinished } from '../../features/scope-chat/unfinished-copy';
import { forgetNewGame } from '../../features/scope-chat/wizard-memory';
import { api, ApiError } from './client';
import { withDeadline } from './deadline';
import { endHeadStart, headStart } from './head-start';
import { apiOrigin, apiUrl } from './origin';
import { clearViewAs } from './view-as';

export const REPO_VISIBILITY_KEY = 'ogm.repoVisibility';
export const AUTH_REQUEST_TIMEOUT_MS = 30_000;
/** Shorter, because no page opens before it is known who is signed in. */
export const SESSION_TIMEOUT_MS = 15_000;
export const SESSION_RETRY_MS = 1_000;

export const authClient = createAuthClient({
  baseURL: apiOrigin || window.location.origin,
  basePath: '/auth',
  fetchOptions: { customFetchImpl: authFetch },
  // Only this question renews a browser's sign-in, and a long game may never ask it by itself (#4833).
  sessionOptions: { refetchInterval: 24 * 60 * 60 },
  plugins: [passkeyClient(), magicLinkClient(), emailOTPClient()],
});

export type Session = typeof authClient.$Infer.Session;
export type RepoVisibility = 'public' | 'private';
export type AuthCapabilities = { providers: string[] };

export function useSession() {
  return authClient.useSession();
}

export async function getAuthCapabilities(): Promise<AuthCapabilities> {
  const response = await authFetch(apiUrl('/auth/providers'));
  const body = (await readResponse(response)) as AuthCapabilities | undefined;
  if (!response.ok) throw new ApiError(response.status, body);
  return body ?? { providers: [] };
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString(), window.location.origin);
  const own = url.origin === (apiOrigin || window.location.origin);
  const method = input instanceof Request ? input.method : (init.method ?? 'GET');
  // Who is signed in is asked once more after a second, as the app's other questions are: one lost request is not a gap.
  const sessionCheck = own && url.pathname === '/auth/get-session' && method === 'GET';
  if (method !== 'GET') endHeadStart();
  const retryable =
    own &&
    [
      '/auth/providers',
      '/auth/sign-in/magic-link',
      '/auth/passkey/generate-authenticate-options',
      '/auth/passkey/generate-register-options',
    ].includes(url.pathname);
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => controller.abort(new DOMException('Request timed out.', 'TimeoutError')),
      sessionCheck ? SESSION_TIMEOUT_MS : AUTH_REQUEST_TIMEOUT_MS,
    );
    const abort = () => controller.abort(init.signal?.reason);
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener('abort', abort, { once: true });
    try {
      const early = sessionCheck && !attempt ? headStart(url.pathname, controller.signal) : undefined;
      const answer = early && (await early);
      if (answer) return answer;
      const response = await fetch(input instanceof Request ? input.clone() : input, {
        ...init,
        credentials: 'include',
        signal: controller.signal,
      });
      if (attempt || !sessionCheck || response.status < 500) return response;
    } catch (error) {
      const tookTooLong = controller.signal.aborted;
      const aborted =
        tookTooLong || (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError');
      const askAgain = sessionCheck ? !tookTooLong : retryable && aborted;
      if (attempt || init.signal?.aborted || !askAgain) throw error;
    } finally {
      window.clearTimeout(timeout);
      init.signal?.removeEventListener('abort', abort);
    }
    if (sessionCheck) await new Promise((resolve) => window.setTimeout(resolve, SESSION_RETRY_MS));
  }
}

/**
 * A New Game begun here goes on on the maker's other devices, until the last of them signs out (#5135). Only the host of
 * the sign-ins can tell which is the last, and another one keeps the game. Signing out never waits long for it.
 */
async function endNewGameWithLastSignIn(expectedSessionId?: string): Promise<void> {
  const here = await api<{ userId: string; sessionId: string; others: number }>('/me/sign-ins');
  if (here.others !== 0 || (expectedSessionId && here.sessionId !== expectedSessionId)) return;
  await endUnfinished(here.userId);
}

export async function signOut(expectedSessionId?: string): Promise<void> {
  await withDeadline(undefined, () => endNewGameWithLastSignIn(expectedSessionId), 3_000).catch(() => undefined);
  const result = await authClient.signOut(
    expectedSessionId ? { fetchOptions: { headers: { 'x-ogm-expected-session-id': expectedSessionId } } } : undefined,
  );
  if (result.error) throw result.error;
  clearViewAs();
  forgetUnsavedEdits();
  forgetNewGame();
  resetChatAssetDrafts();
  navigate('/');
}

/** `available: false`: this host has no way to connect an account yet. */
export type GitHubStatus = { connected: boolean; login?: string; available?: false };

export const GITHUB_UNAVAILABLE = 'Connecting GitHub isn’t available yet.';

export function getGitHubStatus(): Promise<GitHubStatus> {
  return api<GitHubStatus>('/github/connection');
}

// The API proves ownership from the OAuth code GitHub appended to the App's setup URL beside the installation id.
export function connectGitHubInstallation(installationId: string, code: string, userId: string): Promise<GitHubStatus> {
  return api<GitHubStatus>('/github/connect', {
    method: 'POST',
    headers: { 'x-ogm-expected-user-id': userId },
    json: { installationId, code },
  });
}

const installStateKey = 'ogm.githubInstallState';

// GitHub returns the tab's nonce and `next` to the App's setup URL. The initiating user stays in session storage.
export function gitHubInstallUrl(
  next: string,
  userId: string,
  slug = import.meta.env.VITE_GITHUB_APP_SLUG,
): string | null {
  if (!slug) return null;
  const nonce = crypto.randomUUID();
  try {
    sessionStorage.setItem(installStateKey, JSON.stringify({ nonce, userId }));
  } catch {
    return null;
  }
  const url = new URL(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`);
  url.searchParams.set('state', `${nonce}:${next}`);
  return url.href;
}

// Consume the tab's nonce once, then return `next` only to the user who started the install.
export function readGitHubInstallState(state: string | null, userId: string): string | null {
  const separator = state?.indexOf(':') ?? -1;
  if (!state || separator < 0) return null;
  try {
    const saved = sessionStorage.getItem(installStateKey);
    if (saved === null) return null;
    const pending = JSON.parse(saved) as { nonce?: unknown; userId?: unknown } | null;
    if (pending?.nonce !== state.slice(0, separator)) return null;
    sessionStorage.removeItem(installStateKey);
    return pending.userId === userId ? state.slice(separator + 1) : null;
  } catch {
    return null;
  }
}

export function getRepoVisibilityDefault(): RepoVisibility {
  try {
    return localStorage.getItem(REPO_VISIBILITY_KEY) === 'public' ? 'public' : 'private';
  } catch {
    return 'private';
  }
}

export function setRepoVisibilityDefault(value: RepoVisibility): void {
  localStorage.setItem(REPO_VISIBILITY_KEY, value);
}

export function safeNext(value: string | null, fallback: string): string {
  if (!value?.startsWith('/') || value.startsWith('//')) return fallback;
  const target = new URL(value, window.location.origin);
  return target.origin === window.location.origin ? `${target.pathname}${target.search}${target.hash}` : fallback;
}

export function authErrorMessage(error: unknown, fallback: string): string {
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string' &&
    /abort|timed? ?out/i.test(error.message)
  )
    return 'The request took too long. Please try again.';
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return fallback;
}

function navigate(path: string): void {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const text = await response.text();
  if (text === '') return undefined;
  return response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
}
