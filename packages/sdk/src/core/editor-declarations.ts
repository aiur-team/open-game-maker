import { editorControlSets, editorItems, editorSubcategories } from '@ogm/contracts/browser';
import type { ArenaPlacement, GameManifest } from '@ogm/contracts/game';

/**
 * Whether the arena may hold a placement: an `editorPanels` enemy, an item of an arena category, anything a category
 * offers to test, or a catalogue asset in an arena subcategory that has a catalogue. Undefined without an arena.
 */
export function arenaDeclares({ editorPanels, editorCategories = [] }: GameManifest) {
  const panel = editorPanels?.find(({ id }) => id === 'arena')?.arena;
  const categories = editorCategories.filter(({ canvas }) => canvas === 'arena');
  const tested = editorCategories.flatMap(editorSubcategories).filter((entry) => entry.kind === 'test');
  if (!panel && !categories.length && !tested.length) return undefined;
  const catalogues = categories
    .flatMap(editorSubcategories)
    .filter((entry) => entry.kind === 'assets' && entry.catalogue !== undefined);
  const items = [
    ...(panel?.enemies ?? []),
    ...categories.flatMap(editorItems),
    ...tested.flatMap((entry) => entry.items),
  ];
  return ({ enemy, asset }: ArenaPlacement) =>
    (asset === undefined ? items : catalogues).some(({ id }) => id === enemy);
}

export function declaresEditorAction({ editorPanels, editorCategories }: GameManifest, id: string): boolean {
  const sets = [...(editorPanels ?? []), ...(editorCategories?.flatMap(editorControlSets) ?? [])];
  return sets.some(({ actions }) => actions?.some((action) => action.id === id));
}
