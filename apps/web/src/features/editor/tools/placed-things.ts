import type { CSSProperties } from 'react';

import { editorItems, type GameManifest } from '@ogm/contracts/browser';

import type { PagePoint } from '../canvas-view';
import { useEditorShell, type EditorShell } from '../shell';
import { arenaThings } from './arena-things';
import { levelThings } from './level-things';
import { useScenePieces } from './scene-things';

/** Something placed on the canvas, and which of the boards' two handles it has. A piece of a map scene is its asset. */
export type PlacedThing = { id: string; label: string; moves: boolean; turns: boolean; asset?: string };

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

/** The things with what is selected of them. */
export type CanvasThings = PlacedThings & {
  selection: readonly string[];
  select(ids: readonly string[]): void;
  readOnly: boolean;
  /** An open map says itself which thing is at a page point, which are between two, and where one's `.ent` is. */
  map?: {
    at(point: PagePoint): string | undefined;
    between(from: PagePoint, to: PagePoint): readonly string[];
    box(id: string): CSSProperties | undefined;
  };
};

const NOTHING: PlacedThings = {
  ids: [],
  thing: () => undefined,
  remove: () => {},
  move: () => ({ to: () => {}, drop: () => {}, cancel: () => {} }),
  turn: () => ({ to: () => {}, drop: () => {}, cancel: () => {} }),
};

/** Selects things, here and in the running game. */
export function useSelect() {
  const { editor, sessionStore } = useEditorShell();
  return (ids: readonly string[]) => {
    sessionStore.getState().setSelection(ids);
    editor.frame?.select(ids);
  };
}

/**
 * What the tools act on: the pieces of the open map scene, the things in the open arena, which a level's test chip opens
 * too, or the level's own.
 */
export function usePlacedThings(): CanvasThings {
  const shell = useEditorShell();
  const pieces = useScenePieces();
  const select = useSelect();
  if (pieces) return pieces;
  const { arena, session } = shell.editor;
  const level = shell.category?.canvas === 'level' ? levelThings(shell) : NOTHING;
  const things = arena?.active ? arenaThings(shell) : level;
  return { ...things, select, selection: session.selection, readOnly: session.readOnly };
}

/** The label of the card a thing was placed from. An id is unique in its category only, so the open one goes first. */
export const cardLabel = ({ categories, category }: EditorShell, id: string): string | undefined =>
  (category ? [category, ...categories] : categories).flatMap(editorItems).find((item) => item.id === id)?.label;

/** A thing's rotation once it is turned: in 3D, seen from above, degrees count the other way around. */
export function turned(from: number | undefined, clockwise: number, { dimension }: GameManifest): number {
  const degrees = Math.round((from ?? 0) + (dimension === '2d' ? clockwise : -clockwise));
  return ((degrees % 360) + 360) % 360;
}
