import { useRef } from 'react';

/**
 * An opaque value for one stretch of access: new after a sign-out, another account or game, or a refused or
 * unanswered read. It is
 * made here, says nothing about the account, and is never sent anywhere.
 */
export function useAccessGrant(scope: string | undefined, confirmed: boolean): string | undefined {
  const held = useRef<{ scope: string; grant: string }>(undefined);
  if (!confirmed || !scope) held.current = undefined;
  else if (held.current?.scope !== scope) held.current = { scope, grant: crypto.randomUUID() };
  return held.current?.grant;
}
