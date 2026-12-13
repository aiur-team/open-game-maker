import { useEffect, useRef } from 'react';

import { rowFor } from './rows';
import type { StreamedChatMessage } from './stream';

export function MessageList({
  messages,
  visible = true,
  editor = false,
}: {
  messages: StreamedChatMessage[];
  visible?: boolean;
  editor?: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const list = listRef.current;
    if (visible && list && pinned.current) list.scrollTop = list.scrollHeight;
  }, [messages, visible]);

  return (
    <div
      ref={listRef}
      className={editor ? 'build-chat-messages ogm-editor-chat-thread' : 'build-chat-messages'}
      role="log"
      aria-live="polite"
      aria-relevant="additions text"
      onScroll={(event) => {
        const list = event.currentTarget;
        pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 32;
      }}
    >
      {messages.map((message) => {
        const Row = rowFor(message.kind);
        return <Row key={message.id} message={message} messages={messages} editor={editor} />;
      })}
    </div>
  );
}
