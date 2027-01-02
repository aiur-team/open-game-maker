import {
  editorSubcategories,
  type ControlDecl,
  type EditorCategory,
  type EditorSubcategory,
  type GameManifest,
} from '@ogm/contracts/browser';

import { manifestControls } from '../manifest-controls';
import type { EditorSlots } from './slots';

type Places = Partial<Record<keyof EditorSlots, unknown>>;

/** The places that have a module, by file name alone: the game asks this without the editor's script (#4977). */
export const filledPlaces: Places = Object.fromEntries(
  Object.keys(import.meta.glob(['../slots/*.tsx', '!../slots/*.test.tsx'])).map((path) => [
    path.slice(path.lastIndexOf('/') + 1, -'.tsx'.length),
    true,
  ]),
);

/** The slot that draws a chip: its kind, except that a list of music or effects slots is `sound` and one of texts `words`. */
export function panelSlot(
  subcategory: Exclude<EditorSubcategory, { kind: 'group' }>,
  controls: readonly ControlDecl[],
): 'assets' | 'scenes' | 'test' | 'controls' | 'sound' | 'words' | 'look' {
  if (subcategory.kind !== 'controls') return subcategory.kind;
  const picksSound = ({ widget }: ControlDecl) =>
    widget.kind === 'asset' && (widget.assetKind === 'music' || widget.assetKind === 'sfx');
  const own = controls.filter(({ id }) => subcategory.controls.includes(id));
  if (own.some(({ widget }) => widget.kind === 'lines')) return 'words';
  return own.some(picksSound) ? 'sound' : 'controls';
}

/**
 * The places these categories use that no module fills yet. A stand-in there is for building the other places, so a game
 * opens in this shell only when there are none (`usesEditorShell`).
 */
export function unfilledSlots(
  categories: readonly EditorCategory[],
  controls: readonly ControlDecl[],
  slots: Places = filledPlaces,
): (keyof EditorSlots)[] {
  const used = new Set<keyof EditorSlots>();
  for (const category of categories) {
    if (category.canvas) used.add('tools').add('properties');
    if (category.settings) used.add('settings');
    for (const subcategory of editorSubcategories(category)) used.add(panelSlot(subcategory, controls));
  }
  return [...used].filter((slot) => !slots[slot]);
}

/**
 * Whether a game gets Editor v2: it declares its categories, `[]` included, and every place they use has its module. Until
 * then it keeps the v1 editor, so a player never meets a stand-in. `ogm.editor.shell` set to `preview` in the device's
 * storage opens it early, for browser specs and for looking at a place in progress.
 */
export function usesEditorShell(manifest: GameManifest | undefined, slots?: Places): boolean {
  if (!manifest?.editorCategories) return false;
  return previewsShell() || unfilledSlots(manifest.editorCategories, manifestControls(manifest), slots).length === 0;
}

function previewsShell(): boolean {
  try {
    return localStorage.getItem('ogm.editor.shell') === 'preview';
  } catch {
    return false;
  }
}
