import { editorControlSets, type GameManifest } from '@ogm/contracts/browser';

type PanelReport = { id: string; visible: boolean; values?: Record<string, unknown> };

/** What the running game reports about its editor categories, less any of them, or any control, it never declared. */
export function declaredPanelState(
  { editorCategories = [] }: GameManifest,
  reports: readonly PanelReport[],
): Record<string, Omit<PanelReport, 'id'>> {
  return Object.fromEntries(
    reports.flatMap(({ id, visible, values = {} }) => {
      const category = editorCategories.find((declared) => declared.id === id);
      const controls = new Set(category && editorControlSets(category).flatMap((set) => set.controls));
      const known = Object.fromEntries(Object.entries(values).filter(([control]) => controls.has(control)));
      return category ? [[id, { visible, values: known }]] : [];
    }),
  );
}
