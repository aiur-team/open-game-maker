import { useEffect, useLayoutEffect, useRef, type Ref } from 'react';
import { GlassChatMessage, GlassOrb } from '../../components/glass';
import type { VoiceTurn } from './voice-transcript';

export function ComposerVoiceTranscript({
  turns,
  buttonRef,
  covered,
  onShowVoice,
}: {
  turns: VoiceTurn[];
  buttonRef: Ref<HTMLButtonElement>;
  covered: boolean;
  onShowVoice: (() => void) | undefined;
}) {
  const list = useRef<HTMLElement>(null);
  const follow = useRef(true);
  const shown = turns.length > 0;
  const last = turns.at(-1);

  /* The list stands at the newest line unless the reader has scrolled up (#3944). */
  const keepLatest = () => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  };
  useLayoutEffect(keepLatest, [turns.length, last?.id, last?.text, covered]);
  useEffect(() => {
    if (!shown) {
      follow.current = true;
      return;
    }
    if (typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(keepLatest);
    resize.observe(list.current!);
    return () => resize.disconnect();
  }, [shown]);

  return (
    <>
      {onShowVoice && !covered && (
        <GlassOrb
          ref={buttonRef}
          aria-label="Show live voice"
          size="sm"
          className="build-chat-show-voice"
          onClick={onShowVoice}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden
          >
            <path d="M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1" />
          </svg>
        </GlassOrb>
      )}
      {turns.length > 0 && (
        <section
          ref={list}
          onScroll={({ currentTarget }) => {
            follow.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 24;
          }}
          className="build-chat-messages build-chat-voice"
          aria-label="Live voice conversation"
          role="log"
          aria-hidden={covered || undefined}
          aria-live={covered ? 'off' : 'polite'}
        >
          {turns.map(({ id, speaker, text }) => (
            <GlassChatMessage
              className={`build-chat-row text ${speaker === 'user' ? 'creator' : 'agent'}`}
              key={id}
              tone={speaker === 'user' ? 'self' : 'agent'}
              spoken
              aria-label={speaker === 'user' ? 'you' : 'agent'}
            >
              {text}
            </GlassChatMessage>
          ))}
        </section>
      )}
    </>
  );
}
