import { GlassChatMessage } from '../../../components/glass';
import { GlassReplyMessage } from '../../../components/glass/GlassReviewThread';
import { decodeReply } from '../../worker-builds/ticket-reply';
import type { StreamedChatMessage } from '../stream';

export function TextRow({ message }: { message: StreamedChatMessage }) {
  const attachments = message.attachments ?? [];
  if (!message.text && attachments.length === 0) return null;
  const reply = message.actor === 'creator' && message.text ? decodeReply(message.text) : undefined;
  const text = reply ? reply.text : message.text;
  const bubble = (
    <GlassChatMessage
      tone={message.actor === 'creator' ? 'self' : message.actor}
      className={`build-chat-row text ${message.actor}`}
      data-optimistic={message.optimistic || undefined}
    >
      {text ? <p>{text}</p> : null}
      <AttachmentNames attachments={attachments} />
    </GlassChatMessage>
  );
  return reply ? <GlassReplyMessage quote={reply.quote}>{bubble}</GlassReplyMessage> : bubble;
}

export function AttachmentNames({ attachments = [] }: Pick<StreamedChatMessage, 'attachments'>) {
  return attachments.length > 0 ? (
    <ul className="build-chat-attachments">
      {attachments.map(({ id, name }) => (
        <li key={id}>
          <span>{name}</span>
        </li>
      ))}
    </ul>
  ) : null;
}
