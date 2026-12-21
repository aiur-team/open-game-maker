import { createContext, useCallback, useRef, useState } from 'react';
import type { useScopeSession } from './useScopeSession';

type SendKind = 'composer' | 'suggestion';

/** The composer can finish an upload after Talk's view has been replaced. */
export function useScopeSendState() {
  const [pendingSend, setPendingSend] = useState<SendKind>();
  const pendingRef = useRef<SendKind | undefined>(undefined);
  const setSending = useCallback((kind: SendKind, sending: boolean) => {
    if (!sending && pendingRef.current !== kind) return;
    pendingRef.current = sending ? kind : undefined;
    setPendingSend(pendingRef.current);
  }, []);
  return { pendingSend, isSending: () => pendingRef.current !== undefined, setSending };
}

export type ScopeSessionState = ReturnType<typeof useScopeSession> & ReturnType<typeof useScopeSendState>;

export const ScopeSessionContext = createContext<ScopeSessionState | undefined>(undefined);
