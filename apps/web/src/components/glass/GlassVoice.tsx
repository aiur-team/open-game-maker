import { GlassOrb } from './Glass';
import './glass-voice.css';

export function GlassVoiceOrb({ muted, label }: { muted: boolean; label: string }) {
  return (
    <div className="ogm-voice-orb" data-part="voice-orb" data-muted={muted} role="img" aria-label={label}>
      <i />
      <i />
      <i />
      <span className="ogm-voice-orb-core" />
    </div>
  );
}

export function GlassVoiceTimer({ elapsed }: { elapsed: string }) {
  return (
    <span className="ogm-voice-timer" data-part="timer" role="timer" aria-label="Voice call duration">
      <span aria-hidden="true" />
      {elapsed}
    </span>
  );
}

export function GlassVoiceControls({
  muted,
  onMute,
  onEnd,
  onChat,
}: {
  muted: boolean;
  onMute(): void;
  onEnd(): void;
  onChat(): void;
}) {
  return (
    <>
      <GlassOrb
        className="ogm-voice-mute"
        size="fab"
        data-part="mute"
        aria-label={muted ? 'Unmute' : 'Mute'}
        pressed={muted}
        onClick={onMute}
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          {muted ? (
            <path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.9 2.3M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21M4 4l16 16" />
          ) : (
            <>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
            </>
          )}
        </svg>
      </GlassOrb>
      <GlassOrb className="ogm-voice-end" size="fab" tone="danger" data-part="end" aria-label="End" onClick={onEnd}>
        <svg
          width="30"
          height="30"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3.5 13.5c4.7-4.2 12.3-4.2 17 0l-2 2.6-3.4-1.4v-2.4a10 10 0 0 0-6.2 0v2.4l-3.4 1.4z" />
        </svg>
      </GlassOrb>
      <GlassOrb size="fab" data-part="chat" aria-label="Back to chat" onClick={onChat}>
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.1A8 8 0 1 1 20 12z" />
        </svg>
      </GlassOrb>
    </>
  );
}
