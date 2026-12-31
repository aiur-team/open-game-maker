import { editorControlSets } from '@ogm/contracts/browser';
import { editorDeclSchema, type EditorDecl, type GameManifest } from '@ogm/contracts/game';

/** The `editor` block, or nothing where it is wrong: a bad editor must not stop play. */
export const readEditor = ({ editor }: GameManifest): EditorDecl => editorDeclSchema.safeParse(editor).data ?? {};

export function declaresEditorAction({ editorPanels, editorCategories }: GameManifest, id: string): boolean {
  const sets = [...(editorPanels ?? []), ...(editorCategories?.flatMap(editorControlSets) ?? [])];
  return sets.some(({ actions }) => actions?.some((action) => action.id === id));
}
