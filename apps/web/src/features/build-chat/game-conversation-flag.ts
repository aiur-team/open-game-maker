export function privateGameConversationEnabled(): boolean {
  return import.meta.env.VITE_PRIVATE_GAME_CONVERSATION === '1';
}

export const OWNER_ONLY_CHAT = "Only the game's owner can chat with its agent.";
