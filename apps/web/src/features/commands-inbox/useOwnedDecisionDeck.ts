import { useEffect, useState } from 'react';
import type { CreatorCommand } from '@ogm/contracts';

type OpenDeck = {
  creatorId: string;
  sessionId?: string;
  command: CreatorCommand;
  gameScope?: string;
  scopedKeys?: readonly string[];
  taskFeed?: boolean;
};

// An open deck is private to the account and session that opened it.
export function useOwnedDecisionDeck(ownerId: string | undefined, sessionId: string | undefined, denied?: boolean) {
  const [deck, setDeck] = useState<OpenDeck>();
  const visible = deck && deck.creatorId === ownerId && deck.sessionId === sessionId && !denied ? deck : undefined;
  useEffect(() => {
    if (deck && !visible) setDeck(undefined);
  }, [deck, visible]);
  return [visible, setDeck] as const;
}
