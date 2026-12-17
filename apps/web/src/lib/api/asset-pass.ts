/// <reference types="vite/client" />

// The asset origin is another site, so the app's session cookie never reaches it. The API issues a short-lived signed
// pass, scoped to this session, that media and blob URLs carry instead (#3305).
type Pass = { token: string; userId: string; refreshAt: number };

let current: Pass | null = null;
let pending: Promise<void> | null = null;
let askedFor: string | null | undefined;

export function assetPassQuery(): string {
  if (current && Date.now() >= current.refreshAt) void refreshAssetPass();
  return current ? `ogm_pass=${encodeURIComponent(current.token)}` : '';
}

/** Fetch a pass for the signed-in session through the same-site /api proxy; signed out leaves none. */
export function refreshAssetPass(): Promise<void> {
  if (!import.meta.env?.VITE_ASSET_ORIGIN) return Promise.resolve();
  pending ??= fetch('/api/v1/artifacts/asset-pass', { credentials: 'include', cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) {
        current = null;
        return;
      }
      const body = (await response.json()) as { pass?: unknown; userId?: unknown; refreshInMs?: unknown };
      current =
        typeof body.pass === 'string' && typeof body.userId === 'string' && typeof body.refreshInMs === 'number'
          ? { token: body.pass, userId: body.userId, refreshAt: Date.now() + body.refreshInMs }
          : null;
    })
    .catch(() => undefined)
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Re-issue when the API reports a different account than the pass names (sign-in, sign-out, switch). */
export function noteSessionUser(userId: string | null): void {
  if ((current?.userId ?? null) === userId || askedFor === userId) return;
  askedFor = userId;
  void refreshAssetPass();
}
