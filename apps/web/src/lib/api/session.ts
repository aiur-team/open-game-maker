import { useContext } from 'react';

import { useSession as useLiveSession } from './auth';
import { KeptSessionContext } from './kept-session';

/** Who is signed in. Inside a running game, the player it was opened for, also after the sign-in has ended. */
export function useSession(): ReturnType<typeof useLiveSession> {
  const live = useLiveSession();
  const kept = useContext(KeptSessionContext);
  return kept ? { ...live, data: kept.session, isPending: false, error: null } : live;
}
