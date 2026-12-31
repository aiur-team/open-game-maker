import type { ComposerErrorDetail } from '@aiur/conversation';
import { apiFetch, ApiError } from '../../lib/api/client';
import { agentsStartText, clockText } from '../energy/LimitReached';

/** `text` is for the creator; `code` and `message` only go into the report. */
export type ComposerFailure = { code: string; message: string; text: string };

/** An Error with a stable code that picks the creator's text and goes into the report. */
export function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/** An admin stopped what this needs; the server answers so before anything is charged. */
export const pausedByAdmin = (error: unknown): boolean =>
  error instanceof ApiError &&
  error.status === 503 &&
  (error.body as { error?: string } | null)?.error === 'paused_by_admin';

/** What a refusal at a limit says, with the time to come back when the server gave one; nothing for other errors. */
export function chatLimitLine(error: unknown): string | undefined {
  if (pausedByAdmin(error)) return 'Paused by an admin. Try again later.';
  if (!(error instanceof ApiError) || error.status !== 429) return undefined;
  const { error: code, details } = (error.body ?? {}) as { error?: string; details?: { resetsAt?: string } };
  const [limit, again] = code === 'conversation_upload_limit' ? ['Picture', 'send pictures'] : ['Message', 'write'];
  if (!details?.resetsAt) return `${limit} limit reached. Try again later.`;
  // The clock shows no seconds: name the next full minute, or a try at that time could still be too early.
  const at = new Date(Math.ceil(Date.parse(details.resetsAt) / 60_000) * 60_000);
  const today = at.toDateString() === new Date().toDateString();
  const time = today ? `at ${clockText(at)}` : agentsStartText(at.toISOString());
  return `${limit} limit reached. You can ${again} again ${time}.`;
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return code;
  if (error instanceof ApiError) return `api_${error.status}`;
  return error instanceof Error ? error.name : 'unknown';
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  /* Only the cause's name: a WebSocket URL error message can carry the voice token. */
  const name = error instanceof Error ? (error.cause as { name?: unknown } | undefined)?.name : undefined;
  const cause = typeof name === 'string' ? ` (cause ${name})` : '';
  return message + cause;
}

const MIC_BLOCKED =
  'Microphone blocked. In Safari tap aA, Website Settings, Microphone, Allow; or Settings, Apps, Safari, Microphone.';
const UNAVAILABLE = new Set([
  'voice_unavailable',
  'unsupported',
  'token_error',
  'unauthorized',
  'api_403',
  'api_404',
  'api_503',
]);

function creatorText(action: ComposerErrorDetail['action'], code: string): string {
  if (code === 'mic_denied') return MIC_BLOCKED;
  if (code === 'paused_by_admin') return 'Voice is paused by an admin.';
  if (code === 'starting') return 'Still starting. Try again in a moment.';
  if (code === 'dictation_interrupted') return 'Dictation stopped. Review the draft.';
  if (code === 'incomplete_transcript') return 'Review the dictation before continuing.';
  if (code === 'instruction_required') return 'Write a message to start the build.';
  if (code === 'point_in_voice') return 'End the call before sending this comment as text.';
  if (code === 'executor_attachments_full') return 'Remove attachments before sending.';
  if (code === 'executor_delivery_unknown') return 'The message may have arrived. Check the thread before resending.';
  if (code === 'delivery_unknown') return 'The voice message may have arrived. Check the thread before resending.';
  if (code.startsWith('game_speech_playback_')) return 'Could not play the reply. Read it in the conversation.';
  if (code.startsWith('speech_playback_')) return 'Could not play the Executor reply. Read it in the conversation.';
  if (code === 'tagged_message_too_long')
    return 'Message too long with tagged assets. Shorten the message, remove tags, or remove a text attachment.';
  if (action === 'send') return 'Message not sent.';
  if (action === 'upload') return 'Attachment not added.';
  if (UNAVAILABLE.has(code)) return 'Voice unavailable.';
  return 'Voice could not start.';
}

export function describeComposerError({ action, error }: ComposerErrorDetail): ComposerFailure {
  const code = errorCode(error);
  const limit = action === 'send' ? chatLimitLine(error) : undefined;
  return { code, message: errorMessage(error), text: limit ?? creatorText(action, code) };
}

/** Best effort: the report must never surface a second error to the creator. */
export function reportComposerError(
  action: ComposerErrorDetail['action'],
  failure: ComposerFailure,
  targetKind?: string,
) {
  void apiFetch('/voice/client-error', {
    method: 'POST',
    json: {
      action,
      code: failure.code.slice(0, 64),
      message: failure.message.slice(0, 500),
      ...(targetKind ? { target_kind: targetKind } : {}),
    },
  }).catch(() => {});
}

/** A voice call that could not start, so the server shows queued product questions as cards until voice works (#4919). */
export function reportVoiceFailure(error: unknown, targetKind: string) {
  reportComposerError('voice', describeComposerError({ action: 'voice', error }), targetKind);
}
