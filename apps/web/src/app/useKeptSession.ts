import { useEffect, useMemo, useRef } from 'react';

import type { KeptSession } from '../lib/api/kept-session';
import type { useSession } from '../lib/api/session';
import { sessionUnanswered } from './AccountGap';

/**
 * Holds on to the player of a game that runs, so that a sign-in that ends does not take the game away. A new sign-in of
 * the same player keeps the first session's id, which the running game is keyed by. Another player, or a sign-out in
 * another tab, lets go.
 */
export function useKeptSession(live: ReturnType<typeof useSession>, playing: boolean): KeptSession | undefined {
  const kept = useRef<KeptSession['session']>(undefined);
  const ended = useRef(false);
  const signedOut = useRef(false);
  useEffect(() => {
    // Better Auth tells the other tabs through this key.
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key === 'better-auth.message' && newValue?.includes('"signout"')) signedOut.current = true;
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const { data } = live;
  if (data) {
    ended.current = signedOut.current = false;
    if (kept.current?.user.id !== data.user.id || kept.current.session?.id === data.session?.id) kept.current = data;
  } else if (!live.isPending && !sessionUnanswered(live)) ended.current = true;
  if (ended.current && (!playing || signedOut.current)) kept.current = undefined;

  const session = kept.current;
  const over = ended.current;
  return useMemo(() => session && { session, ended: over, playing }, [session, over, playing]);
}
