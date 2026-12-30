import { GlassSlider } from '../../components/glass';
import './text-size.css';

/** The one text-size control: app Settings and in-game Accessibility both use it. */
export function TextSizeSlider({ value, onChange }: { value: number; onChange(value: number): void }) {
  return (
    <label className="text-size">
      <span aria-hidden="true">A</span>
      <GlassSlider
        aria-label="Text size"
        material="canvas"
        /* The full range stored settings allow, so nobody loses a large size they already use. */
        min={0.75}
        max={2}
        step={0.05}
        value={value}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
      <span aria-hidden="true">A</span>
    </label>
  );
}
