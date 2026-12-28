import { hasOwnerRights, type OwnedGame } from '../../routes/admin/guard';

export function privateGameConversationEnabled(): boolean {
  return import.meta.env.VITE_PRIVATE_GAME_CONVERSATION === '1';
}

export const OWNER_ONLY_CHAT = "Only the game's owner can chat with its agent.";

/** Whether this viewer may write in the game's chat. */
export function mayChat(game: OwnedGame, viewerId: string | undefined): boolean {
  return !privateGameConversationEnabled() || hasOwnerRights(game, viewerId);
}
