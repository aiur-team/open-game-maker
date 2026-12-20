import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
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
  const [away, setAway] = useState(false);

  // Keep the latest message in view while leaving readers free to scroll back.
  useEffect(() => {
    const list = log.current;
    if (list && pinned.current) list.scrollTop = list.scrollHeight;
  });
  useEffect(() => {
    const list = log.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(() => {
      if (pinned.current) list.scrollTop = list.scrollHeight;
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, []);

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
          setAway(!pinned.current);
        }}
      >
        {children}
        {/* Kevin (#2954 r3): scrolled above the latest message, a centred down arrow returns to it. */}
        {away && (
          <GlassOrb
            size="sm"
            className="build-chat-latest"
            aria-label="Scroll to latest message"
            onClick={() => {
              const list = log.current;
              if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
            }}
          >
            <Icon name="arrowRight" />
          </GlassOrb>
        )}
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
