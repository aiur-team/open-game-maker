import { useCallback } from 'react';

import { useDock } from '../../features/build-chat/dock';
import { privateGameConversationEnabled } from '../../features/build-chat/game-conversation-flag';

export const OWNER_ONLY_CHAT = "Only the game's owner can chat with its agent.";

/**
 * The game menu's "Ask for a change". With the private conversation on, only the game's owner gets agent replies
 * (#3488), so only the owner gets the entry, and it opens the chat without leaving play (#2973).
 */
export function useAskForChange({
  peer,
  canEdit,
  ownsGame,
  mode,
  disabledReason,
  requestMode,
  gameId,
  branchId,
  title,
}: {
  peer: boolean;
  canEdit: boolean;
  ownsGame: boolean;
  mode: 'play' | 'edit';
  disabledReason?: string;
  requestMode(mode: 'edit'): Promise<boolean>;
  gameId: string;
  branchId: string;
  title: string;
}) {
  const privateChat = privateGameConversationEnabled();
  const reason = disabledReason ?? (privateChat && canEdit && !ownsGame ? OWNER_ONLY_CHAT : undefined);
  const disabled = peer || !canEdit || (privateChat && !ownsGame) || Boolean(reason);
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
