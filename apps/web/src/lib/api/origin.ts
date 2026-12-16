/// <reference types="vite/client" />

function configuredOrigin(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) return '';
  const url = new URL(value);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (value !== url.origin && value !== url.origin + '/')
  ) {
    throw new TypeError('VITE_API_ORIGIN must be an HTTP(S) origin');
  }
  return url.origin;
}

/** An empty origin keeps the development and tailnet proxy paths relative. */
export const apiOrigin = configuredOrigin(import.meta.env?.VITE_API_ORIGIN);

export function apiUrl(path: string): string {
  return `${apiOrigin}${path}`;
}

const apiResourcePath = /^\/(?:api|auth|blobs)(?:\/|$)/u;

/** Older API responses and Games cache entries can still point at the app proxy. */
export function apiResourceUrl(url: string): string;
export function apiResourceUrl(url: string | null | undefined): string | undefined;
export function apiResourceUrl(url: string | null | undefined): string | undefined {
  if (!url || !apiOrigin) return url ?? undefined;
  const appOrigin = globalThis.location?.origin;
  const path = appOrigin && url.startsWith(`${appOrigin}/`) ? url.slice(appOrigin.length) : url;
  return apiResourcePath.test(path) ? apiUrl(path) : url;
}

export function apiResourceCredentials(url: string | null | undefined): 'use-credentials' | undefined {
  return apiOrigin && apiResourceUrl(url)?.startsWith(`${apiOrigin}/`) ? 'use-credentials' : undefined;
}

export function apiMediaProps(url: string | null | undefined) {
  return { src: apiResourceUrl(url), crossOrigin: apiResourceCredentials(url) };
}

/** Cross-origin API resources use the same cookie mode as API requests. */
export function fetchApiResource(url: string, init?: RequestInit): Promise<Response> {
  return apiResourceCredentials(url)
    ? fetch(apiResourceUrl(url), { ...init, credentials: 'include' })
    : fetch(url, init);
}
