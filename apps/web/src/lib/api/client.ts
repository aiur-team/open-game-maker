/// <reference types="vite/client" />

import { noteSessionUser } from './asset-pass';
import { endHeadStart, headStart } from './head-start';
import { apiUrl } from './origin';
import { noteServerTime } from './server-clock';

export type ApiInit = RequestInit & {
  json?: unknown;
  /** What a missing sign-in proof does: true opens the sign-in page, a function runs instead of it. */
  reauthenticate?: boolean | (() => unknown);
  maxResponseBytes?: number;
  expectedUserId?: string;
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`api ${status}`);
    this.name = 'ApiError';
  }
}

/** The details of the answer that refused a request with this code; undefined for any other failure. */
export function refusal(error: unknown, code: string): Record<string, unknown> | undefined {
  const body = error instanceof ApiError ? (error.body as { error?: unknown; details?: object } | null) : null;
  return body?.error === code ? { ...body.details } : undefined;
}

/** The server of the makers' work didn't answer. Playing goes on without it (#4734). */
export function studioAway(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 503 &&
    (error.body as { error?: unknown } | null | undefined)?.error === 'studio_unavailable'
  );
}
export const STUDIO_AWAY = 'Editing isn’t available right now.';

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const response = await apiFetch(path, init);
  const responseBody = await readBody(response, init.maxResponseBytes);
  if (!response.ok) {
    throw new ApiError(response.status, responseBody);
  }

  return responseBody as T;
}

export type OptionalCapability<T> = { available: true; value: T } | { available: false };

export async function optionalApi<T>(path: string, init?: ApiInit): Promise<OptionalCapability<T>> {
  try {
    return { available: true, value: await api<T>(path, init) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { available: false };
    throw error;
  }
}

export async function apiFetch(path: string, init: ApiInit = {}): Promise<Response> {
  requireApiPath(path);
  const { json, reauthenticate = false, expectedUserId, ...requestInit } = init;
  delete requestInit.maxResponseBytes;
  const headers = new Headers(requestInit.headers);
  if (expectedUserId) headers.set('x-ogm-expected-user-id', expectedUserId);
  const webBuild = import.meta.env.VITE_WEB_BUILD_SHA as string | undefined;
  if (webBuild && /^[0-9a-f]{40}$/u.test(webBuild)) headers.set('x-ogm-web-build', webBuild);
  let body = requestInit.body;
  if (json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(json);
  }
  const reads = (requestInit.method ?? 'GET') === 'GET';
  if (!reads) endHeadStart();
  const plain = reads && !expectedUserId && body == null;
  const early = plain ? headStart(`/api/v1${path}`, requestInit.signal) : undefined;
  const given = early && (await early);
  const response =
    given ?? (await fetch(apiUrl(`/api/v1${path}`), { ...requestInit, body, credentials: 'include', headers }));
  /* An early answer waited for the app, so its time is not now. */
  if (!given) noteServerTime(response.headers);
  if (reauthenticate && response.status === 401 && typeof window !== 'undefined') {
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (body && typeof body === 'object' && 'error' in body && body.error === 'fresh_sign_in_required') {
      if (typeof reauthenticate === 'function') reauthenticate();
      else openSignIn();
    }
  }
  const userId = response.headers.get('x-ogm-user-id');
  noteSessionUser(userId);
  if (expectedUserId && response.ok && userId !== expectedUserId) throw new ApiError(409, { error: 'account_changed' });
  const capability = response.headers.get('x-ogm-capability');
  const platformRole = response.headers.get('x-ogm-platform-role');
  if (
    typeof window !== 'undefined' &&
    path !== '/me' &&
    userId &&
    (capability === 'player' || capability === 'creator') &&
    (platformRole === 'none' || platformRole === 'admin' || platformRole === 'maintainer' || platformRole === 'qa')
  ) {
    window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId, capability, platformRole } }));
  }
  return response;
}

function openSignIn(): void {
  window.dispatchEvent(new Event('ogm:fresh-sign-in-required'));
  const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const params = new URLSearchParams({ next, reauth: '1' });
  try {
    window.location.assign(`/signin?${params}`);
  } catch {
    // Embedded shells can reject navigation; preserve the API error for the page fallback.
  }
}

export function sse(path: string): EventSource {
  requireApiPath(path);
  return new EventSource(apiUrl(`/api/v1${path}`), { withCredentials: true });
}

function requireApiPath(path: string): void {
  if (!path.startsWith('/')) {
    throw new TypeError('API paths must start with /');
  }
}

async function readBody(response: Response, maxBytes?: number): Promise<unknown> {
  if (response.status === 204) return undefined;

  let text: string;
  if (maxBytes === undefined || !response.body) {
    text = await response.text();
  } else {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    text = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error('response too large');
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }
  if (text === '') return undefined;

  const contentType = response.headers.get('content-type') ?? '';
  return contentType.includes('application/json') ? JSON.parse(text) : text;
}
