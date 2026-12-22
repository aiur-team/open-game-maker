import { editorItems, type GameManifest } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import { useEditorShell, type EditorShell } from '../shell';
import { arenaThings } from './arena-things';
import { levelThings } from './level-things';

/** Something placed on the canvas, and which of the boards' two handles it has. */
export type PlacedThing = { id: string; label: string; moves: boolean; turns: boolean };

/** Something in the creator's hand. */
export type Held<Change> = {
  /** Show it changed by this much since it was taken. */
  to(change: Change): void;
  /** Leave it so, as one step for Undo. */
  drop(): void;
  /** Put it back. */
  cancel(): void;
};

export type PlacedThings = {
  /** What to follow on the canvas. */
  ids: readonly string[];
  thing(id: string | undefined): PlacedThing | undefined;
  remove(ids: readonly string[]): void;
  /** Take things in hand at a page point, the first of them by the finger. They move by page pixels. */
  move(ids: readonly string[], at: PagePoint): Held<PagePoint>;
  /** Take a thing to turn it, in degrees clockwise. */
  turn(id: string): Held<number>;
};

const NOTHING: PlacedThings = {
  ids: [],
  thing: () => undefined,
  remove: () => {},
  move: () => ({ to: () => {}, drop: () => {}, cancel: () => {} }),
  turn: () => ({ to: () => {}, drop: () => {}, cancel: () => {} }),
};

/** What the tools act on: the things in the open arena, which a level's test chip opens too, or the level's own. */
export function usePlacedThings(): PlacedThings {
  const shell = useEditorShell();
  if (shell.editor.arena?.active) return arenaThings(shell);
  return shell.category?.canvas === 'level' ? levelThings(shell) : NOTHING;
}

/** The label of the card a thing was placed from. An id is unique in its category only, so the open one goes first. */
export const cardLabel = ({ categories, category }: EditorShell, id: string): string | undefined =>
  (category ? [category, ...categories] : categories).flatMap(editorItems).find((item) => item.id === id)?.label;

/** A thing's rotation once it is turned: in 3D, seen from above, degrees count the other way around. */
export function turned(from: number | undefined, clockwise: number, { dimension }: GameManifest): number {
  const degrees = Math.round((from ?? 0) + (dimension === '2d' ? clockwise : -clockwise));
  return ((degrees % 360) + 360) % 360;
}
