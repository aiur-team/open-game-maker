import { editorSubcategories, type EditorCategory } from '@ogm/contracts';

import { dataLine } from './data-line.js';

/** A panel of the editor that a button can open. */
export type ChatPanel = { panel: string; label: string };
const MAX_PANELS = 40;

export const chatPanels = (categories: readonly EditorCategory[]): ChatPanel[] =>
  categories
    .flatMap((category) =>
      editorSubcategories(category).map(({ id, label }) => ({ panel: `${category.id}/${id}`, label })),
    )
    .slice(0, MAX_PANELS);

export const panelLines = (panels: readonly ChatPanel[]): string[] =>
  panels.map(({ panel, label }) => dataLine({ panel, label: label.slice(0, 60) }));
