import type { GameManifest } from '@ogm/contracts/browser';
import type { ReactNode } from 'react';

import type { PresetId } from './presets';

type Diagram = Exclude<PresetId, 'game'> | 'tap';

/* A landscape phone like the Buttons row's icons (icons.ts touchButtons), with each control where the layout puts it:
   a move stick or d-pad on the left, buttons or an aim stick on the right. */
const dot = (cx: number, cy: number) => <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={1.7} fill="currentColor" />;
const stick = (cx: number) => (
  <g key={cx}>
    <circle cx={cx} cy={12.5} r={4} />
    <circle cx={cx} cy={12.5} r={1.2} fill="currentColor" />
  </g>
);
const arc = [dot(21.5, 14.5), dot(24.5, 10.5), dot(27, 15)];

const DIAGRAMS: Record<Diagram, ReactNode> = {
  stick: [stick(8.5), ...arc],
  diamond: [stick(8.5), dot(24, 7.5), dot(20.5, 11.5), dot(27.5, 11.5), dot(24, 15.5)],
  dpad: [<path key="pad" d="M7 7.5h3v3.5h3.5v3H10v3.5H7V14H3.5v-3H7Z" />, ...arc],
  aim: [stick(8.5), stick(23.5)],
  tap: [dot(9, 12.5), ...arc],
};

/** The diagram nearest the game's own layout, so Game shows what the game ships with. */
function gameDiagram(inputs: GameManifest['inputs']): Diagram {
  const set = inputs.controls?.gameplay;
  if (set?.layout === 'two-stick') return 'aim';
  if (set?.layout === 'dpad') return 'dpad';
  if (set?.layout === 'tap') return 'tap';
  return set?.buttonLayout === 'diamond' ? 'diamond' : 'stick';
}

/** A layout's switch icon; Game adds a star so it reads as the game's own layout next to the standard ones. */
export function PresetIcon({ preset, inputs }: { preset: PresetId; inputs: GameManifest['inputs'] }) {
  const diagram = preset === 'game' ? gameDiagram(inputs) : preset;
  return (
    <svg
      className="ogm-controller-preset-icon"
      viewBox="0 0 32 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="1" y="1" width="30" height="18" rx="4" />
      {DIAGRAMS[diagram]}
      {preset === 'game' && (
        <path d="m16 2.6.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3Z" fill="currentColor" strokeWidth="0.8" />
      )}
    </svg>
  );
}
