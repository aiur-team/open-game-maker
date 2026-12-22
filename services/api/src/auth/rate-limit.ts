// Fixed one-hour windows held in memory; the API is a single process.
export function createRateLimiter(max: number, windowMs = 60 * 60 * 1000, maxKeys = 10_000) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const live = (key: string, nowMs: number) => {
    const entry = hits.get(key);
    return entry && entry.resetAt > nowMs ? entry : undefined;
  };
  /** Whether a key has to wait, without counting a try. */
  const spent = (key: string, nowMs = Date.now()): boolean => {
    if (key.length > 320) return true;
    const entry = live(key, nowMs);
    if (entry) return entry.count >= max;
    if (hits.size < maxKeys) return false;
    for (const [stale, { resetAt }] of hits) if (resetAt <= nowMs) hits.delete(stale);
    return hits.size >= maxKeys;
  };
  const allow = (key: string, nowMs = Date.now()): boolean => {
    if (spent(key, nowMs)) return false;
    const entry = live(key, nowMs);
    if (entry) entry.count += 1;
    else hits.set(key, { count: 1, resetAt: nowMs + windowMs });
    return true;
  };
  /** When the key's window ends (epoch ms); nothing for a key that has none. */
  return Object.assign(allow, { spent, resetAt: (key: string) => hits.get(key)?.resetAt });
}

export function clientIp(headers: Headers): string {
  return headers.get('x-nf-client-connection-ip') ?? headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';
}
