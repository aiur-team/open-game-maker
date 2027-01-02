import { editorItems, editorSubcategories } from './editor-categories.js';
import type { ArenaPlacement } from './game-editor.js';
import type { GameManifest } from './game.js';

/**
 * Whether the arena may hold a placement: an `editorPanels` enemy, an item of an arena category, anything a category
 * offers to test, or a catalogue asset in an arena subcategory that has a catalogue. Undefined without an arena.
 */
export function arenaDeclares({
  editorPanels,
  editorCategories = [],
}: Pick<GameManifest, 'editorPanels' | 'editorCategories'>) {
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

/**
 * The ids of a layout in the order their waves come, in the order they stand. A missing `wave` is 1, and a wave nobody
 * is in is skipped, so the next comes at once: waves 3 and 1 are two waves.
 */
export function arenaWaves(layout: readonly Pick<ArenaPlacement, 'id' | 'wave'>[]): string[][] {
  const waves = new Map<number, string[]>();
  for (const { id, wave = 1 } of layout) waves.set(wave, [...(waves.get(wave) ?? []), id]);
  return [...waves].sort(([one], [other]) => one - other).map(([, ids]) => ids);
}
