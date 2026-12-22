import { editorControlSets, type GameManifest } from '@ogm/contracts/browser';

type PanelReport = { id: string; visible: boolean; values?: Record<string, unknown> };

/** What the running game reports about its editor panels and categories, less any of them, or any control, it never declared. */
export function declaredPanelState(
  { editorPanels = [], editorCategories = [] }: GameManifest,
  reports: readonly PanelReport[],
): Record<string, Omit<PanelReport, 'id'>> {
  const declared = [
    ...editorPanels,
    ...editorCategories.map((category) => ({
      id: category.id,
      controls: editorControlSets(category).flatMap(({ controls }) => controls),
    })),
  ];
  return Object.fromEntries(
    reports.flatMap(({ id, visible, values = {} }) => {
      const panels = declared.filter((panel) => panel.id === id);
      const controls = new Set<string>(panels.flatMap((panel) => panel.controls));
      const known = Object.fromEntries(Object.entries(values).filter(([control]) => controls.has(control)));
      return panels.length ? [[id, { visible, values: known }]] : [];
    }),
  );
}
