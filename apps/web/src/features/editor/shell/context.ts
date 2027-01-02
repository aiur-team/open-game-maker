import { createContext, useContext } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import type { ControlDecl, EditorCategory, EditorSubcategory } from '@ogm/contracts/browser';

import type { GameEditorProps } from '../GameEditor';
import type { EditorSessionState } from '../session';
import type { SnapPrefs } from '../SnapPrefs';
import type { EditorSize } from './size';

/** Stands for a thing's id while the properties are those of several. */
export const SEVERAL = 'several';

/** A thing on the canvas: a placed arena item or a design entity, by its id. */
export type EditorThing = { id: string; label: string };
export type EditorLeaf = Exclude<EditorSubcategory, { kind: 'group' }>;

export type EditorCrumb = { label: string; open?(): void };

export type EditorShell = {
  gameId: string;
  size: EditorSize;

  /** Where the creator is. All are undefined for a game that declares no categories. */
  categories: readonly EditorCategory[];
  category?: EditorCategory;
  /** The open chip; for a group, its open child. */
  subcategory?: EditorLeaf;
  /** Open a category at one of its chips, `open("map", "dressing", "crypt")` inside a group. Without one, at its first. */
  open(category: string, ...chips: string[]): void;

  /** The gear is pressed: the panel shows the open scene's settings or the category's, in place of the chip's cards. */
  settings?: 'scene' | 'category';
  /** The open category's gear has the designer of the on-screen controls that every player starts with. */
  hasDefaultControls: boolean;
  /** The panel is folded away. */
  folded: boolean;
  /** Closes the panel, or opens it again. */
  fold(folded: boolean): void;
  /** Open settings, or without an argument go back to the chip's cards. */
  openSettings(settings?: 'scene' | 'category'): void;
  /** The thing whose properties are open. */
  thing?: EditorThing;
  /** Show a thing's properties, or close them. */
  openProperties(thing?: EditorThing): void;
  /** The map scene that is open on the canvas. */
  scene?: string;

  /** `select`, `hand`, `trash` or `edit`. Choosing one leaves the canvas as it is. */
  tool: string;
  setTool(tool: string): void;
  /** Grid snapping for whatever is placed or moved, remembered per game. */
  snap: SnapPrefs;
  setSnap(snap: SnapPrefs): void;
  /** Set while a card is dragged over the canvas: on an upright phone the tool nav folds to its orb. */
  dragging: boolean;
  setDragging(dragging: boolean): void;

  /** The game is running from the editor. */
  playing: boolean;
  play(): void;
  edit(): void;

  /** The game's declared controls; categories name them by id. */
  controls: readonly ControlDecl[];
  /** The design session, the arena, the running game and every command, as the v1 editor has them. */
  editor: GameEditorProps;
  sessionStore: StoreApi<EditorSessionState>;
};

export const EditorShellContext = createContext<EditorShell | undefined>(undefined);

/** The editor around a slot. */
export function useEditorShell(): EditorShell {
  const shell = useContext(EditorShellContext);
  if (!shell) throw new Error('useEditorShell needs an EditorShell');
  return shell;
}
