/// <reference types="vite/client" />

// The asset origin is another site, so the app's session cookie never reaches it. The API issues a short-lived signed
// pass, scoped to this session, that media and blob URLs carry instead (#3305).
type Pass = { token: string; userId: string; refreshAt: number };

let current: Pass | null = null;
let pending: Promise<void> | null = null;
let asked: { userId: string | null; at: number } | undefined;
const RETRY_MS = 60_000;

export function assetPassQuery(): string {
  if (current && Date.now() >= current.refreshAt) void refreshAssetPass();
  return current ? `ogm_pass=${encodeURIComponent(current.token)}` : '';
}

/** The request for a pass that is on its way, if any. An old pass is asked for anew. */
export function pendingAssetPass(): Promise<void> | null {
  assetPassQuery();
  return pending;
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
  if ((current?.userId ?? null) === userId) return;
  // A failed request is retried at most once a minute, not on every API response.
  if (asked?.userId === userId && Date.now() - asked.at < RETRY_MS) return;
  asked = { userId, at: Date.now() };
  void refreshAssetPass();
}
