import type { ArenaPlacement } from '@ogm/contracts/browser';

import type { GameFrameController } from './frame';

type Now = {
  active: boolean;
  closing: boolean;
  playing: boolean;
  layout: ArenaPlacement[];
  frame: GameFrameController | undefined;
};

/** Shows the arena's things as `change` makes them. A game that plays, or has closed its arena, is told nothing. */
export function previewArena(
  { active, closing, playing, layout, frame }: Now,
  change: (entry: ArenaPlacement) => ArenaPlacement,
) {
  if (active && !closing && !playing)
    frame?.editorArena?.({ phase: 'edit', layout: structuredClone(layout.map(change)) });
}
