import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  GlassChatMessage,
  GlassDialog,
  GlassVoiceControls,
  GlassVoiceOrb,
  GlassVoiceTimer,
} from '../../components/glass';
import { useSpokenCaption, type ReplyPlayback } from './spoken-captions';
import { usePointing } from '../editor/point/point-store';
import './voice-live.css';

const VOICE_STATUS = {
  connecting: 'Connecting',
  listening: 'Listening',
  speaking: 'Agent speaking',
};

type Props = {
  turns: readonly {
    id: string;
    speaker: 'user' | 'assistant';
    text: string;
    interim?: boolean;
    interimFrom?: number;
  }[];
  status: keyof typeof VOICE_STATUS;
  startedAt?: number;
  muted: boolean;
  onMute(): void;
  onEnd(): void;
  onChat(): void;
  playback?: ReplyPlayback;
};

export function VoiceLive({ turns, status, startedAt, muted, onMute, onEnd, onChat, playback }: Props) {
  const [now, setNow] = useState(Date.now);
  const transcript = useRef<HTMLDivElement>(null);
  const followTranscript = useRef(true);
  const spoken = useSpokenCaption(turns, playback);
  /* Pointing needs the editor: it folds this page as Chat does, and the call goes on (#4473). */
  const pointing = usePointing((state) => state.on);
  useEffect(() => {
    if (pointing) onChat();
  }, [pointing, onChat]);

  useEffect(() => {
    if (startedAt === undefined) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [startedAt]);

  useLayoutEffect(() => {
    if (followTranscript.current && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns]);

  const seconds = Math.max(0, Math.floor((now - (startedAt ?? now)) / 1000));
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <GlassDialog variant="live-voice" title="Live voice" className="voice-live" onClose={onChat}>
      <div className="voice-live-controls" onKeyDown={moveVoiceControlFocus}>
        <GlassVoiceControls muted={muted} onMute={onMute} onEnd={onEnd} onChat={onChat} />
      </div>
      <div className="voice-live-orb">
        <GlassVoiceOrb muted={muted} label={muted ? 'Muted' : VOICE_STATUS[status]} />
      </div>
      <div className="voice-live-copy">
        <div className="voice-live-time">
          <GlassVoiceTimer elapsed={elapsed} />
        </div>
        <div
          className="voice-live-transcript"
          data-part="transcript"
          role="log"
          aria-label="Live voice transcript"
          aria-live="polite"
          aria-relevant="additions text"
          ref={transcript}
          tabIndex={turns.length ? 0 : undefined}
          onKeyDown={(event) => {
            if (event.key.startsWith('Arrow')) event.stopPropagation();
          }}
          onScroll={({ currentTarget }) => {
            followTranscript.current =
              currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 24;
            currentTarget.toggleAttribute('data-reviewing', !followTranscript.current);
          }}
        >
          <div className="voice-live-messages">
            {turns.map((turn) => {
              const self = turn.speaker === 'user';
              const heard = spoken?.id === turn.id ? spoken.offset : undefined;
              const unspokenFrom = self ? undefined : (heard ?? (turn.interim ? (turn.interimFrom ?? 0) : undefined));
              return (
                <GlassChatMessage key={turn.id} tone={self ? 'self' : 'agent'} data-speaker={turn.speaker}>
                  <span className="voice-live-speaker">{self ? 'You: ' : 'Agent: '}</span>
                  <span>
                    {self ? turn.text : captionWords(turn.text, unspokenFrom ?? turn.text.length)}
                    {unspokenFrom !== undefined && <i className="ogm-voice-caret" aria-hidden="true" />}
                  </span>
                </GlassChatMessage>
              );
            })}
          </div>
        </div>
      </div>
    </GlassDialog>
  );
}

// Agent captions keep one span per word: speech only changes classes, so the live region doesn't repeat them.
function captionWords(text: string, unspokenFrom: number) {
  let start = 0;
  return text.split(/(?<=\s)/).map((word) => {
    const at = start;
    start += word.length;
    return (
      <span key={at} className={at >= unspokenFrom ? 'ogm-voice-interim' : undefined}>
        {word}
      </span>
    );
  });
}

// The app maps D-pad and left stick input to arrows. Keep those events inside the modal.
function moveVoiceControlFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const { key } = event;
  if (!key.startsWith('Arrow')) return;
  event.preventDefault();
  event.stopPropagation();
  const buttons = [...event.currentTarget.querySelectorAll('button')];
  const focused = buttons.findIndex((button) => button === document.activeElement);
  const step = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  buttons[focused + step]?.focus();
}
