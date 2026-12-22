import { editorControlSets, editorItems, editorSubcategories } from '@ogm/contracts/browser';
import type { ArenaPlacement, GameManifest } from '@ogm/contracts/game';

/**
 * Whether the arena may hold a placement: an `editorPanels` enemy, an item of an arena category, or a catalogue asset
 * in one of its subcategories that has a catalogue. Undefined without an arena.
 */
export function arenaDeclares({ editorPanels, editorCategories }: GameManifest) {
  const panel = editorPanels?.find(({ id }) => id === 'arena')?.arena;
  const categories = editorCategories?.filter(({ canvas }) => canvas === 'arena') ?? [];
  if (!panel && !categories.length) return undefined;
  const catalogues = categories
    .flatMap(editorSubcategories)
    .filter((entry) => entry.kind === 'assets' && entry.catalogue !== undefined);
  const items = [...(panel?.enemies ?? []), ...categories.flatMap(editorItems)];
  return ({ enemy, asset }: ArenaPlacement) =>
    (asset === undefined ? items : catalogues).some(({ id }) => id === enemy);
}

export function declaresEditorAction({ editorPanels, editorCategories }: GameManifest, id: string): boolean {
  const sets = [...(editorPanels ?? []), ...(editorCategories?.flatMap(editorControlSets) ?? [])];
  return sets.some(({ actions }) => actions?.some((action) => action.id === id));
}
