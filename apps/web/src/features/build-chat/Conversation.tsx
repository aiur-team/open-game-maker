import { useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

import { GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { AiurComposer } from './AiurComposer';
import { ChatSignIn } from './ChatSignIn';
import { ChatCovered } from './stop-composer-voice';
import { ChatConfirmationContext, type ChatConfirmation } from './useChatConfirmation';
import './chat.css';

export function Conversation({
  children,
  composer,
  confirmation,
  beforeComposer,
  composerVisible = true,
  logClassName = 'build-chat-messages',
  firstKey,
  onNearTop,
}: {
  children: ReactNode;
  composer?: ComponentProps<typeof AiurComposer>;
  /** The chat's sign-in step: it sits above the composer, which keeps its draft and waits for it. */
  confirmation?: ChatConfirmation;
  beforeComposer?: ReactNode;
  composerVisible?: boolean;
  logClassName?: string;
  /** The oldest line's key: when it changes, older lines were added above and the reader's place is kept. */
  firstKey?: string;
  /** Called when the reader nears the top, or the lines do not fill the view, to load older lines. */
  onNearTop?(): void;
}) {
  const covered = useContext(ChatCovered);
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
        <ChatConfirmationContext value={confirmation}>{children}</ChatConfirmationContext>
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
      <div style={{ display: composerVisible ? 'contents' : 'none' }}>
        {confirmation?.confirming && (
          <ChatSignIn viewerId={confirmation.viewerId!} sends={confirmation.sends} onFinish={confirmation.finish} />
        )}
        {composer && (
          <div style={{ display: 'contents' }} inert={confirmation?.confirming}>
            <AiurComposer
              {...composer}
              confirmation={confirmation}
              sendDisabled={composer.sendDisabled || confirmation?.confirming}
              voiceTarget={covered ? undefined : composer.voiceTarget}
              isVisible={composerVisible && !covered}
            />
          </div>
        )}
      </div>
    </>
  );
}
