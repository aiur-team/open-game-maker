import { GlassChatStep } from '../../components/glass';
import { rowFor } from './rows';
import type { StreamedChatMessage } from './stream';

export function MessageRows({ messages, thinking }: { messages: StreamedChatMessage[]; thinking?: boolean }) {
  return (
    <>
      {messages.map((message) => {
        const Row = rowFor(message.kind);
        return <Row key={message.id} message={message} messages={messages} />;
      })}
      {thinking && (
        <GlassChatStep state="working" live role="status">
          Thinking…
        </GlassChatStep>
      )}
    </>
  );
}
