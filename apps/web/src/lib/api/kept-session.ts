import { createContext, useContext } from 'react';

import type { Session } from './auth';

/** The sign-in an open game holds on to. `ended`: the server no longer knows it. The editor lets go then. */
export type KeptSession = { session: Session; ended: boolean; playing: boolean };

export const KeptSessionContext = createContext<KeptSession | undefined>(undefined);

/** Whether the player's sign-in ended while this game was open. */
export const useSignInEnded = (): boolean => useContext(KeptSessionContext)?.ended === true;

/** Whether a refusal may only mean that the sign-in ended, so the running game stays as it is. */
export const useKeepsSession = (): boolean => useContext(KeptSessionContext)?.playing === true;
