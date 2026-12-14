import type { Ref } from 'react';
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
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M4 12h1M8 8v8M12 5v14M16 8v8M20 12h-1" />
          </svg>
        </GlassOrb>
      )}
      {turns.length > 0 && (
        <section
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
