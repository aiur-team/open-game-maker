export const EDITOR_FOCUS_ZONES = {
  bar: 'editor-bar',
  tools: 'editor-tools',
  scenes: 'editor-scenes',
  panels: 'editor-panels',
  rail: 'editor-rail',
  palette: 'editor-palette',
  canvas: 'editor-canvas',
  inspector: 'editor-inspector',
  arena: 'editor-arena',
} as const;

export type EditorFocusZone = (typeof EDITOR_FOCUS_ZONES)[keyof typeof EDITOR_FOCUS_ZONES];
