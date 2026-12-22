import { useCallback } from 'react';

import { useDock } from '../../features/build-chat/dock';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';

/**
 * The game menu's "Ask for a change", for everybody who may edit the game (#3791). With the private conversation on, it
 * opens the chat without leaving play (#2973).
 */
export function useAskForChange({
  peer,
  canEdit,
  mode,
  disabledReason: reason,
  requestMode,
  gameId,
  branchId,
  title,
}: {
  peer: boolean;
  canEdit: boolean;
  mode: 'play' | 'edit';
  disabledReason?: string;
  requestMode(mode: 'edit'): Promise<boolean>;
  gameId: string;
  branchId: string;
  title: string;
}) {
  const privateChat = privateGameConversationEnabled();
  const disabled = peer || !canEdit || Boolean(reason);
  const ask = useCallback(() => {
    if (disabled) return;
    const draft = { gameId, branchId, title };
    if (privateChat && mode === 'play') return useDock.getState().startEdit(draft);
    void requestMode('edit').then((changed) => {
      if (changed) useDock.getState().startEdit(draft);
    });
  }, [branchId, disabled, gameId, mode, privateChat, requestMode, title]);
  return { ask, disabled, reason };
}
