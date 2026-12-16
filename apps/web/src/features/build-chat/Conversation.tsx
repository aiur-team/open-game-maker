import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';

import { AiurComposer } from './AiurComposer';
import './chat.css';

export function Conversation({
  children,
  composer,
  beforeComposer,
  composerVisible,
  logClassName = 'build-chat-messages',
}: {
  children: ReactNode;
  composer?: ComponentProps<typeof AiurComposer>;
  beforeComposer?: ReactNode;
  composerVisible?: boolean;
  logClassName?: string;
}) {
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  // Keep the latest message in view while leaving readers free to scroll back.
  useEffect(() => {
    const list = log.current;
    if (list && pinned.current) list.scrollTop = list.scrollHeight;
  });

  return (
    <>
      <div
        ref={log}
        className={logClassName}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        onScroll={(event) => {
          const list = event.currentTarget;
          pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 32;
        }}
      >
        {children}
      </div>
      {beforeComposer}
      {composer &&
        (composerVisible === undefined ? (
          <AiurComposer {...composer} />
        ) : (
          <div style={{ display: composerVisible ? 'contents' : 'none' }}>
            <AiurComposer {...composer} isVisible={composerVisible} />
          </div>
        ))}
    </>
  );
}
