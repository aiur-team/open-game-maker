import { createHash } from 'node:crypto';

/** Keep grant tokens, query strings, and arbitrary asset paths out of authorization diagnostics. */
export function authorizationResource(pathname: string): string {
  const parts = pathname.split('/');
  const suffix =
    parts[1] === 'd'
      ? parts.slice(5).join('/')
      : parts[1] === 'g'
        ? parts.slice(4).join('/')
        : parts[1] === 'a'
          ? parts.slice(1).join('/')
          : '';
  if (/^__ogm_(?:frame_observer_v2|audio_output_v2|preview_bootstrap)\.js$/u.test(suffix)) return suffix;
  if (/^a\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(suffix)) return suffix;
  return `sha256:${createHash('sha256').update(suffix).digest('hex')}`;
}

export type AuthorizationDiagnostic = {
  gameId?: string;
  buildId?: string;
  resource: string;
  outcome: 'not_allowed' | 'timeout' | 'unavailable' | 'incomplete' | 'invalid_grant' | 'file_miss' | 'not_found';
};

/** Batch individual 404s so a failed asset burst does not produce one journal write per request. */
export function createAuthorizationLogger(
  write: (line: string) => void,
  now: () => number = Date.now,
): (diagnostic: AuthorizationDiagnostic) => void {
  let pending: (AuthorizationDiagnostic & { timestamp: string })[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!pending.length) return;
    const requests = pending;
    pending = [];
    write(JSON.stringify({ event: 'game-404-batch', service: 'games-host', requests }));
  };
  return (diagnostic) => {
    pending.push({ ...diagnostic, timestamp: new Date(now()).toISOString() });
    if (pending.length >= 64) flush();
    else timer ??= setTimeout(flush, 50);
  };
}
