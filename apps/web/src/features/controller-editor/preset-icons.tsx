import type { PresetId } from './presets';

const ring = (cx: number, cy: number, r = 3) => <circle cx={cx} cy={cy} r={r} />;

/* Line glyphs for the preset switch, drawn like the app's icons: round strokes in currentColor. */
const GLYPHS: Record<PresetId, React.ReactNode> = {
  game: (
    <path d="M5 9h14a3 3 0 0 1 3 3v2a3 3 0 0 1-5.2 2L15 14H9l-1.8 2A3 3 0 0 1 2 14v-2a3 3 0 0 1 3-3ZM7 11v3M5.5 12.5h3" />
  ),
  diamond: (
    <>
      {ring(12, 5)}
      {ring(5, 12)}
      {ring(19, 12)}
      {ring(12, 19)}
    </>
  ),
  dpad: <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z" />,
  stick: (
    <>
      {ring(7, 15, 4.5)}
      {ring(17, 8, 2.5)}
      {ring(19, 15, 2.5)}
    </>
  ),
  aim: (
    <>
      {ring(6.5, 14, 4.5)}
      {ring(17.5, 14, 4.5)}
      <path d="M17.5 7V4M17.5 14h0" />
    </>
  ),
};

export function PresetGlyph({ preset }: { preset: PresetId }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {GLYPHS[preset]}
    </svg>
  );
}
