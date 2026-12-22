import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { AiurComposer } from './AiurComposer';
import './chat.css';

export function Conversation({
  children,
  composer,
  beforeComposer,
  composerVisible,
  composerLocked,
  logClassName = 'build-chat-messages',
  firstKey,
  onNearTop,
}: {
  children: ReactNode;
  composer?: ComponentProps<typeof AiurComposer>;
  beforeComposer?: ReactNode;
  composerVisible?: boolean;
  composerLocked?: boolean;
  logClassName?: string;
  /** The oldest line's key: when it changes, older lines were added above and the reader's place is kept. */
  firstKey?: string;
  /** Called when the reader nears the top, or the lines do not fill the view, to load older lines. */
  onNearTop?(): void;
}) {
  const log = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const top = useRef(0);
  const [away, setAway] = useState(false);

  const last = useRef({ height: 0, first: firstKey });

  // Keep the latest message in view while leaving readers free to scroll back; lines added above keep their place.
  useLayoutEffect(() => {
    const list = log.current;
    if (!list) return;
    if (pinned.current) list.scrollTop = list.scrollHeight;
    else if (firstKey !== last.current.first) list.scrollTop += list.scrollHeight - last.current.height;
    top.current = list.scrollTop;
    last.current = { height: list.scrollHeight, first: firstKey };
    if (onNearTop && list.scrollHeight <= list.clientHeight) onNearTop();
  });
  useEffect(() => {
    const list = log.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(() => {
      if (pinned.current) list.scrollTop = list.scrollHeight;
      top.current = list.scrollTop;
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, []);

  return (
    <>
      <div
        ref={log}
        className={firstKey === undefined ? logClassName : `conversation-log ${logClassName}`}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        onScroll={(event) => {
          const list = event.currentTarget;
          // A late event for our own scroll can arrive after a phone turned and the view shrank. The reader has not
          // moved then, however far away the latest message now is (#3637).
          const atLatest = list.scrollHeight - list.scrollTop - list.clientHeight <= 32;
          if (atLatest || list.scrollTop !== top.current) pinned.current = atLatest;
          top.current = list.scrollTop;
          setAway(!pinned.current);
          if (onNearTop && list.scrollTop < 200) onNearTop();
        }}
      >
        {children}
        {/* Kevin (#2954 r3): scrolled above the latest message, a centred down arrow returns to it. */}
        {away && (
          <GlassOrb
            size="sm"
            material="solid"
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
        (composerVisible === undefined && composerLocked === undefined ? (
          <AiurComposer {...composer} />
        ) : (
          <div style={{ display: composerVisible === false ? 'none' : 'contents' }} inert={composerLocked}>
            <AiurComposer {...composer} isVisible={composerVisible} />
          </div>
        ))}
    </>
  );
}
