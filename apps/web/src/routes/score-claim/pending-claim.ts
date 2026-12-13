const keyPrefix = 'ogm.pendingScoreClaim.';
const claimLifetimeMs = 20 * 60 * 1000;

type PendingClaim = { payload: string; expiresAt: number };

function readClaim(key: string): PendingClaim | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const { payload, expiresAt } = JSON.parse(raw) as Partial<PendingClaim>;
    if (typeof payload === 'string' && typeof expiresAt === 'number' && expiresAt > Date.now()) {
      return { payload, expiresAt };
    }
  } catch {
    // Treat a damaged entry the same way as an expired one.
  }
  return null;
}

export function storePendingClaim(payload: string): string | null {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(keyPrefix) && !readClaim(key)) localStorage.removeItem(key);
    }
    const nonce = crypto.randomUUID();
    localStorage.setItem(keyPrefix + nonce, JSON.stringify({ payload, expiresAt: Date.now() + claimLifetimeMs }));
    return nonce;
  } catch {
    // The original QR can be scanned after sign-in if storage is unavailable.
    return null;
  }
}

export function loadPendingClaim(nonce: string | null): string {
  try {
    if (nonce && /^[0-9a-f-]{36}$/.test(nonce)) return readClaim(keyPrefix + nonce)?.payload ?? '';
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return '';
}

export function consumePendingClaim(nonce: string) {
  try {
    localStorage.removeItem(keyPrefix + nonce);
  } catch {
    // An unavailable store cannot supply the score on a second visit.
  }
}

export function signInForClaim(nonce: string | null, mode?: 'reauth' | 'switch-account'): string {
  const next = `/s?${new URLSearchParams({ pending: nonce ?? '' })}`;
  const params = new URLSearchParams({ next });
  if (mode) params.set(mode, '1');
  return `/signin?${params}`;
}
