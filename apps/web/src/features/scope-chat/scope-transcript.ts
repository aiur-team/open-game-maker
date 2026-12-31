import type { ChatCommand } from '@ogm/contracts';
import type { StreamedChatMessage } from '../build-chat/stream';

export type ScopeTurn = {
  id: string;
  who: 'you' | 'builder';
  text: string;
  /** The creator said it: the message was dictated. */
  spoken?: true;
  quickReply?: { jobId: string; command: ChatCommand };
  suggestions?: string[];
};

export function scopeTurn({
  id,
  actor,
  text,
  kind,
  job_id: replyJobId,
  command,
  spoken,
}: StreamedChatMessage): ScopeTurn[] {
  if (actor === 'system') return [];
  if (actor === 'agent' && kind === 'text' && replyJobId.startsWith('draft:') && command?.decision_id === '' && text) {
    return [{ id, who: 'builder', text, suggestions: command.options.map(({ label }) => label) }];
  }
  // Single text choices can be answered in the interview. Media and multi-pick reviews need their review surface.
  if (
    actor === 'agent' &&
    command &&
    command.choice_kind !== 'media' &&
    command.pick !== 'many' &&
    command.options.length > 0 &&
    command.options.every((option) => !option.media_id && !option.playable)
  ) {
    return [{ id, who: 'builder', text: command.question, quickReply: { jobId: replyJobId, command } }];
  }
  return text ? [{ id, who: actor === 'creator' ? 'you' : 'builder', text, ...(spoken ? { spoken } : {}) }] : [];
}

/** What a send passes after the text: nothing for a typed message without files. */
export function spokenArgs(attachments?: string[], spoken?: true): [string[]?, true?] {
  if (spoken) return [attachments, spoken];
  return attachments ? [attachments] : [];
}
