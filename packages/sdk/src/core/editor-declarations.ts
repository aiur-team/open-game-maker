import { editorControlSets, editorItems, editorSubcategories } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts/game';

/**
 * What the arena may be sent: `editorPanels` enemies, the items of arena categories, and what any category offers to
 * test. Undefined without an arena.
 */
export function declaredArenaIds({ editorPanels, editorCategories = [] }: GameManifest): Set<string> | undefined {
  const panel = editorPanels?.find(({ id }) => id === 'arena')?.arena;
  const placed = editorCategories.filter(({ canvas }) => canvas === 'arena');
  const tested = editorCategories.flatMap(editorSubcategories).filter((entry) => entry.kind === 'test');
  if (!panel && !placed.length && !tested.length) return undefined;
  const items = [...(panel?.enemies ?? []), ...placed.flatMap(editorItems), ...tested.flatMap((entry) => entry.items)];
  return new Set(items.map(({ id }) => id));
}

export function declaresEditorAction({ editorPanels, editorCategories }: GameManifest, id: string): boolean {
  const sets = [...(editorPanels ?? []), ...(editorCategories?.flatMap(editorControlSets) ?? [])];
  return sets.some(({ actions }) => actions?.some((action) => action.id === id));
}
