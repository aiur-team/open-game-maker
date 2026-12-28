import { GlassOrb } from '../../components/glass/Glass';
import { ReviewGlyph } from '../../components/glass/GlassReviewCard';

/** The same two-arrow review control for non-media command options. */
export function ReviewAgainToggle({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  disabled?: boolean;
}) {
  return (
    <GlassOrb
      size="sm"
      tone={checked ? 'create' : 'glass'}
      aria-label="Ask for another round"
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <ReviewGlyph name="recycle" />
    </GlassOrb>
  );
}
