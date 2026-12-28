/// <reference types="vite/client" />

import { assetPassQuery } from './asset-pass';

function configuredOrigin(raw: string | undefined, name = 'VITE_API_ORIGIN'): string {
  const value = raw?.trim();
  if (!value) return '';
  const url = new URL(value);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (value !== url.origin && value !== url.origin + '/')
  ) {
    throw new TypeError(`${name} must be an HTTP(S) origin`);
  }
  return url.origin;
}

/** An empty origin keeps the development and tailnet proxy paths relative. */
export const apiOrigin = configuredOrigin(import.meta.env?.VITE_API_ORIGIN);

/** Game bytes, media and blobs come from here, never through the app host's /api proxy (#3305). */
export const assetOrigin = configuredOrigin(import.meta.env?.VITE_ASSET_ORIGIN, 'VITE_ASSET_ORIGIN');

/** Hashed game blobs are read here before the NUC (#3307). Must end in `/`; unset, every byte comes from the NUC. */
export const assetCdnRoot = configuredRoot(import.meta.env?.VITE_ASSET_CDN_ROOT);

/** Prod: published game frames load from this CDN games origin with an API play token (#3324). Unset: the NUC. */
const gamesCdnOrigin = configuredOrigin(import.meta.env?.VITE_GAMES_CDN_ORIGIN, 'VITE_GAMES_CDN_ORIGIN') || undefined;

/** What the authenticated frame reads from the CDN. */
export const frameCdn = { assetCdnRoot, gamesCdnOrigin };

function configuredRoot(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.pathname.endsWith('/') || url.origin + url.pathname !== value)
    throw new TypeError('VITE_ASSET_CDN_ROOT must be an https URL ending in /');
  return url.href;
}

const framePath = /^\/api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes)\//u;
const passPath = /^\/(?:blobs\/|api\/v1\/artifacts\/(?:media|blob)\/)/u;

/** Frame bytes authorize with the broker's frame binding; media and blobs carry the asset pass in the URL. */
export function apiUrl(path: string): string {
  if (assetOrigin && framePath.test(path)) return `${assetOrigin}${path}`;
  if (assetOrigin && passPath.test(path)) {
    const pass = assetPassQuery();
    return `${assetOrigin}${path}${pass ? `${path.includes('?') ? '&' : '?'}${pass}` : ''}`;
  }
  return `${apiOrigin}${path}`;
}

/** The same addresses with the pass of now, in place of an older one or none. Takes a `srcset` too. */
export function renewAssetPass(addresses: string): string {
  return addresses.replace(/[^\s,]+/gu, (address) => {
    if (!assetOrigin || !address.startsWith(`${assetOrigin}/`)) return address;
    const url = new URL(address);
    url.searchParams.delete('ogm_pass');
    return passPath.test(url.pathname) ? apiUrl(url.pathname + url.search) : address;
  });
}

const apiResourcePath = /^\/(?:api|auth|blobs)(?:\/|$)/u;

/** Older API responses and Games cache entries can still point at the app proxy. */
export function apiResourceUrl(url: string): string;
export function apiResourceUrl(url: string | null | undefined): string | undefined;
export function apiResourceUrl(url: string | null | undefined): string | undefined {
  if (!url || (!apiOrigin && !assetOrigin)) return url ?? undefined;
  const appOrigin = globalThis.location?.origin;
  const path = appOrigin && url.startsWith(`${appOrigin}/`) ? url.slice(appOrigin.length) : url;
  return apiResourcePath.test(path) ? apiUrl(path) : url;
}

export function apiResourceCredentials(url: string | null | undefined): 'use-credentials' | 'anonymous' | undefined {
  const resolved = apiResourceUrl(url);
  // The asset origin authorizes from the signed pass in its URL, so media loads in CORS mode without cookies.
  if (assetOrigin && resolved?.startsWith(`${assetOrigin}/`)) return 'anonymous';
  return apiOrigin && resolved?.startsWith(`${apiOrigin}/`) ? 'use-credentials' : undefined;
}

export function apiMediaProps(url: string | null | undefined) {
  return { src: apiResourceUrl(url), crossOrigin: apiResourceCredentials(url) };
}

/** Cross-origin API resources use the same cookie mode as API requests. */
export function fetchApiResource(url: string, init?: RequestInit): Promise<Response> {
  return apiResourceCredentials(url) === 'use-credentials'
    ? fetch(apiResourceUrl(url), { ...init, credentials: 'include' })
    : fetch(apiResourceUrl(url), init);
}
