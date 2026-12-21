import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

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
  const [away, setAway] = useState(false);

  const last = useRef({ height: 0, viewport: 0, first: firstKey });

  // Keep the latest message in view while leaving readers free to scroll back; lines added above keep their place.
  useLayoutEffect(() => {
    const list = log.current;
    if (!list) return;
    if (pinned.current) list.scrollTop = list.scrollHeight;
    else if (firstKey !== last.current.first) list.scrollTop += list.scrollHeight - last.current.height;
    last.current = { height: list.scrollHeight, viewport: list.clientHeight, first: firstKey };
    if (onNearTop && list.scrollHeight <= list.clientHeight) onNearTop();
  });
  useLayoutEffect(() => {
    const list = log.current;
    if (!list) return;
    const keepLatest = () => {
      const height = list.scrollHeight;
      if (pinned.current) list.scrollTop = height;
      last.current.height = height;
      last.current.viewport = list.clientHeight;
    };
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(keepLatest);
    resize?.observe(list);
    // Reviews and other asynchronous children render inside the log without resizing its fixed scroll box.
    const mutations = new MutationObserver(keepLatest);
    mutations.observe(list, { childList: true, subtree: true, characterData: true });
    list.addEventListener('load', keepLatest, true);
    return () => {
      resize?.disconnect();
      mutations.disconnect();
      list.removeEventListener('load', keepLatest, true);
    };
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
          // A dock transition can resize the log and dispatch a scroll event before its ResizeObserver.
          // Preserve the existing pin through that layout-induced scroll; scrolling in a stable viewport still unpins.
          if (pinned.current && last.current.viewport > 0 && last.current.viewport !== list.clientHeight) {
            list.scrollTop = list.scrollHeight;
            last.current.viewport = list.clientHeight;
            return;
          }
          last.current.viewport = list.clientHeight;
          pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight <= 32;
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
