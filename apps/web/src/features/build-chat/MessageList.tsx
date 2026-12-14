import { rowFor } from './rows';
import type { StreamedChatMessage } from './stream';

export function MessageRows({ messages }: { messages: StreamedChatMessage[] }) {
  return messages.map((message) => {
    const Row = rowFor(message.kind);
    return <Row key={message.id} message={message} messages={messages} />;
  });
}
