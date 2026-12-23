import { savesPath } from '@ogm/contracts/browser';

import { tabId } from '../../features/editor/api';
import { apiUrl } from '../../lib/api/origin';

/** Said once when a save stays on this device because the same account plays this game on another one. */
export const SAVE_ELSEWHERE = 'Playing on another device. Progress here stays on this device for now';

/** The page the player is looking at is the device they are using. */
export const inUse = () => typeof document === 'undefined' || document.visibilityState === 'visible';

/** Calls `onUse` whenever the player comes back to this device (page shown, window focused); returns the stop. */
export function onDeviceUse(onUse: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => {
    if (inUse()) onUse();
  };
  document.addEventListener('visibilitychange', handler);
  window.addEventListener('focus', handler);
  return () => {
    document.removeEventListener('visibilitychange', handler);
    window.removeEventListener('focus', handler);
  };
}

/**
 * Each upload asks for the play lease of the device that queued it. A lease held by another device answers 423, so the
 * save stays queued on this device and goes up once this device holds the lease again; `onRefused` says so.
 */
export function leasedFetch(scope: { gameId: string; userId: string }, onRefused: () => void): typeof fetch {
  return async (path, init) => {
    if (init?.method === 'PUT') {
      const headers = new Headers(init.headers);
      const key = headers.get('idempotency-key') ?? '';
      const deviceId = key.slice(0, key.lastIndexOf(':'));
      const lease = await fetch(apiUrl(`/api/v1${savesPath(scope.gameId)}/lease`), {
        method: 'POST',
        credentials: 'include',
        signal: init.signal,
        headers: { 'content-type': 'application/json', 'x-save-user': scope.userId },
        body: JSON.stringify({ deviceId, tabId }),
      });
      if (lease.status === 409) {
        onRefused();
        return new Response(lease.body, { status: 423, headers: lease.headers });
      }
      if (!lease.ok) return lease;
    }
    return fetch(path, { ...init, credentials: 'include' });
  };
}
