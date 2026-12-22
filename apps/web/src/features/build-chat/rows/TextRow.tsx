import { GlassChatMessage } from '../../../components/glass';
import type { StreamedChatMessage } from '../stream';

export function TextRow({ message }: { message: StreamedChatMessage }) {
  const attachments = message.attachments ?? [];
  if (!message.text && attachments.length === 0) return null;
  return (
    <GlassChatMessage
      tone={message.actor === 'creator' ? 'self' : message.actor}
      className={`build-chat-row text ${message.actor}`}
      text={message.text}
      data-optimistic={message.optimistic || undefined}
    >
      {attachments.length > 0 ? (
        <ul className="build-chat-attachments">
          {attachments.map(({ id, name }) => (
            <li key={id}>
              <span>{name}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </GlassChatMessage>
  );
}
