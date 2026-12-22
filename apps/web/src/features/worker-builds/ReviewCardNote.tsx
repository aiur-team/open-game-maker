import type { VoiceTarget } from '@ogm/contracts';
import { GlassBoardInput } from '../../components/glass/GlassBoard';
import { GlassReviewOrb, ReviewGlyph } from '../../components/glass/GlassReviewCard';
import { useReviewDictation } from '../../routes/review/useReviewDictation';

export function ReviewCardNote({
  label,
  value,
  onChange,
  again,
  onAgain,
  ready,
  onSend,
  disabled,
  readOnly,
  dictationTarget,
  perItem = false,
}: {
  label: string;
  value: string;
  onChange(value: string): void;
  again: boolean;
  onAgain(): void;
  ready: boolean;
  onSend(): void;
  disabled?: boolean;
  readOnly?: boolean;
  dictationTarget?: VoiceTarget;
  perItem?: boolean;
}) {
  const target = dictationTarget?.kind === 'edit' ? dictationTarget : undefined;
  const voice = useReviewDictation(target?.game_id ?? '', target?.creator_id, (text) => {
    onChange(
      [value, text]
        .filter(Boolean)
        .join(' ')
        .slice(0, perItem ? 1000 : 2000),
    );
  });
  return (
    <>
      <div className="rv-row">
        <GlassReviewOrb
          aria-label="Ask for another round"
          className="again"
          aria-pressed={again}
          disabled={disabled || readOnly}
          onClick={onAgain}
        >
          <ReviewGlyph name="recycle" />
        </GlassReviewOrb>
        <div className="rv-ft">
          <GlassBoardInput
            aria-label={label}
            placeholder={perItem ? label : 'Add a note'}
            maxLength={perItem ? 1000 : 2000}
            value={value}
            disabled={disabled || voice.phase !== 'idle'}
            readOnly={readOnly}
            onChange={(event) => onChange(event.target.value)}
          />
          <GlassReviewOrb
            aria-label={voice.phase === 'recording' ? 'Stop dictation' : 'Dictate'}
            aria-pressed={voice.phase === 'recording'}
            disabled={!voice.available || disabled || readOnly || voice.phase === 'transcribing'}
            onClick={voice.toggle}
          >
            <ReviewGlyph name="mic" />
          </GlassReviewOrb>
          {ready && (
            <GlassReviewOrb
              aria-label="Send review"
              className="send"
              disabled={disabled || voice.phase !== 'idle'}
              onClick={onSend}
            >
              <ReviewGlyph name="send" />
            </GlassReviewOrb>
          )}
        </div>
      </div>
      {voice.error && <p role="alert">{voice.error}</p>}
    </>
  );
}
