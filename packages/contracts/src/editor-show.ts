import { z } from 'zod';

import type { Settable } from './editor-change.js';
import { editorControlSets, type EditorCategory } from './editor-categories.js';
import { ContextToken, EditorContext } from './editor-context.js';

const Value = z.union([z.number().finite(), z.boolean(), z.string().max(200)]);
const Panel = EditorContext.shape.panel.unwrap();

/** What the chat's answer points at in the editor (#4461): a setting, things by their marks, or a panel. */
export const ChatShow = z.union([
  z.strictObject({ control: ContextToken, suggest: Value.optional() }),
  z.strictObject({ marks: z.array(z.number().int().min(1).max(12)).min(1).max(12) }),
  z.strictObject({ panel: Panel }),
]);
export type ChatShow = z.output<typeof ChatShow>;
export const MAX_SHOWN = 3;

/** One button under a reply, as the chat keeps it. Nothing opens, is marked or is set before somebody presses it. */
export type OfferedShow = { label: string } & (
  | { control: string; suggest?: Settable }
  | { ids: string[]; canvas: 'level' | 'arena' | 'scene'; scene?: string }
  | { panel: string }
);

/** Where a control is: the first `category/chip` that has it, else `category` alone for the settings behind its gear. */
export function controlPanel(categories: readonly EditorCategory[], control: string): string | undefined {
  const places = categories.flatMap((category) =>
    editorControlSets(category)
      .filter(({ controls }) => controls.includes(control))
      .map((set) => ('id' in set ? `${category.id}/${set.id}` : category.id)),
  );
  return places.find((place) => place.includes('/')) ?? places[0];
}
