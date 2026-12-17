export function privateGameConversationEnabled(): boolean {
  return import.meta.env.VITE_PRIVATE_GAME_CONVERSATION === '1';
}
