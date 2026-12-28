/* What a server's refusal of a message means for the chat that sent it. */
import { ApiError } from '../../lib/api/client';

export function lostGameConversationAccess(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404, 409].includes(error.status);
}

export const refusedWith = (error: unknown, code: string): boolean =>
  error instanceof ApiError && (error.body as { error?: unknown } | null)?.error === code;

export function refusedUpload(error: unknown): boolean {
  return error instanceof ApiError && [400, 413, 415, 422].includes(error.status);
}

/** The server takes no message naming an asset its sender may not use. */
export const refusedAssets = (error: unknown): boolean => refusedWith(error, 'asset_not_allowed');

export function firstSendRefused(error: unknown): boolean {
  return lostGameConversationAccess(error) && !refusedWith(error, 'conversation_turn_in_progress');
}
