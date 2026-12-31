/** What a module in `../slots/` uses to fill its place in the editor. */
export {
  SEVERAL,
  useEditorShell,
  type EditorCrumb,
  type EditorLeaf,
  type EditorShell,
  type EditorThing,
} from './context';
export { EditorIcon } from './icons';
export { EditorOverlay, PanelChips, PanelTools, usePanelTrail } from './panel-parts';
export type { EditorSize } from './size';
export type { EditorPanelProps, EditorSlots } from './slots';
export { EDITOR_TOOLS } from './ToolNav';
export { useEditorControls, type EditorControls } from './use-controls';
