import './cat-board.css';
import './preview-range.css';

/** The boards' `.rng` track, with a transparent range input over it that seeks by touch, mouse, keys and pad. */
export function PreviewRange({
  label,
  value,
  max,
  onSeek,
}: {
  label: string;
  value: number;
  max: number;
  onSeek(value: number): void;
}) {
  const progress = `${(value / max) * 100}%`;
  return (
    <div className="rng">
      <b style={{ width: progress }} />
      <i style={{ left: progress }} />
      <input
        type="range"
        aria-label={label}
        min={0}
        max={max}
        step="any"
        value={value}
        onChange={(event) => onSeek(Number(event.currentTarget.value))}
      />
    </div>
  );
}
