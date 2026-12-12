import { saveClaimPath } from './claim';

const prefix = 'ogm.pendingSaveClaim.';
const lifetime = 20 * 60 * 1000;
const noncePattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function readPending(key: string): string | null {
  const raw = localStorage.getItem(key);
  if (raw) {
    try {
      const { payload, expiresAt } = JSON.parse(raw) as { payload?: unknown; expiresAt?: unknown };
      if (typeof payload === 'string' && typeof expiresAt === 'number' && expiresAt > Date.now()) return payload;
    } catch {
      // A broken entry cannot be resumed.
    }
    localStorage.removeItem(key);
  }
  return null;
}

export function prunePendingSaveClaims() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) readPending(key);
    }
  } catch {
    // Private browsing may deny storage access entirely.
  }
}

export function storePendingClaim(payload: string): string | null {
  try {
    prunePendingSaveClaims();
    const nonce = crypto.randomUUID();
    localStorage.setItem(prefix + nonce, JSON.stringify({ payload, expiresAt: Date.now() + lifetime }));
    window.setTimeout(prunePendingSaveClaims, lifetime);
    return nonce;
  } catch {
    return null;
  }
}

export function takePendingClaim(nonce: string): string | null {
  if (!noncePattern.test(nonce)) return null;
  try {
    const key = prefix + nonce;
    const payload = readPending(key);
    localStorage.removeItem(key);
    return payload;
  } catch {
    return null;
  }
}

export function signInForSave(nonce: string | null, reauth = false): string {
  const next =
    nonce && noncePattern.test(nonce) ? `${saveClaimPath}?${new URLSearchParams({ pending: nonce })}` : saveClaimPath;
  const params = new URLSearchParams({ next });
  if (reauth) params.set('reauth', '1');
  return `/signin?${params}`;
}
