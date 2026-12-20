import type { ChatCommand } from '@ogm/contracts';
import type { StreamedChatMessage } from '../build-chat/stream';

export type ScopeTurn = {
  id: string;
  who: 'you' | 'builder';
  text: string;
  quickReply?: { jobId: string; command: ChatCommand };
};

export function scopeTurn({ id, actor, text, job_id: replyJobId, command }: StreamedChatMessage): ScopeTurn[] {
  if (actor === 'system') return [];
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
  return text ? [{ id, who: actor === 'creator' ? 'you' : 'builder', text }] : [];
}
