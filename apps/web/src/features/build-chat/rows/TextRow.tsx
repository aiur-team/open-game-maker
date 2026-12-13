import { GlassChatMessage } from '../../../components/glass';
import type { StreamedChatMessage } from '../stream';

export function TextRow({ message, editor }: { message: StreamedChatMessage; editor?: boolean }) {
  const attachments = message.attachments ?? [];
  if (!message.text && attachments.length === 0) return null;
  const content = (
    <>
      {message.text ? <p>{message.text}</p> : null}
      {attachments.length > 0 ? (
        <ul className="build-chat-attachments">
          {attachments.map(({ id, name }) => (
            <li key={id}>
              <span>{name}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
  if (editor) {
    return (
      <GlassChatMessage
        tone={message.actor === 'creator' ? 'self' : message.actor === 'agent' ? 'agent' : 'system'}
        data-optimistic={message.optimistic || undefined}
      >
        {content}
      </GlassChatMessage>
    );
  }
  return (
    <article className={`build-chat-row text ${message.actor}`} data-optimistic={message.optimistic || undefined}>
      {content}
    </article>
  );
}
