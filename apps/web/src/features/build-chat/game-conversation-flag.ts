export function privateGameConversationEnabled(): boolean {
  return import.meta.env.VITE_PRIVATE_GAME_CONVERSATION === '1';
}

export const EDITORS_ONLY_CHAT = 'Only people who can edit this game can chat with its agent.';
export const OWNER_ONLY_TASK_CHAT = "Only the game's owner can chat about a finished task.";
/** What the chat says when the server refuses its viewer, by the server's error code. */
export const CLOSED_CHAT: Partial<Record<string, string>> = {
  conversation_editors_only: EDITORS_ONLY_CHAT,
  conversation_owner_only: OWNER_ONLY_TASK_CHAT,
};
