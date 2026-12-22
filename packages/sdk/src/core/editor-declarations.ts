import { editorControlSets, editorItems } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts/game';

/** What the arena may place: `editorPanels` enemies and the items of arena categories. Undefined without an arena. */
export function declaredArenaIds({ editorPanels, editorCategories }: GameManifest): Set<string> | undefined {
  const panel = editorPanels?.find(({ id }) => id === 'arena')?.arena;
  const categories = editorCategories?.filter(({ canvas }) => canvas === 'arena') ?? [];
  if (!panel && !categories.length) return undefined;
  return new Set([...(panel?.enemies ?? []), ...categories.flatMap(editorItems)].map(({ id }) => id));
}

export function declaresEditorAction({ editorPanels, editorCategories }: GameManifest, id: string): boolean {
  const sets = [...(editorPanels ?? []), ...(editorCategories?.flatMap(editorControlSets) ?? [])];
  return sets.some(({ actions }) => actions?.some((action) => action.id === id));
}
