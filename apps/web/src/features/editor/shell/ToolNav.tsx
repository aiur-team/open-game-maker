import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { GlassBoardButton } from '../../../components/glass';
import { useCanvasView } from '../canvas-view';
import { useEditorShell } from './context';
import { EditorIcon } from './icons';

/** The same four tools in every game with things to place, in the boards' order. */
export const EDITOR_TOOLS = [
  { id: 'select', label: 'Select' },
  { id: 'hand', label: 'Hand' },
  { id: 'trash', label: 'Trash' },
  { id: 'edit', label: 'Edit' },
] as const;

/** The left nav's frame, from V2CellarArena.dc.html line 23; collapsed, V2NavCollapsed's orb with the active tool. */
export function ToolNav({
  collapsed,
  onCollapse,
  children,
}: {
  collapsed: boolean;
  onCollapse(collapsed: boolean): void;
  children: ReactNode;
}) {
  const { tool } = useEditorShell();
  const active = EDITOR_TOOLS.find(({ id }) => id === tool) ?? EDITOR_TOOLS[0];
  const adding = useCanvasView((view) => view.adding) && active.id === 'select';
  /* Edit folds them while it is the pressed one, so the keys and a controller go on from the button in their place. */
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && collapsed && document.activeElement === document.body)
      document.querySelector<HTMLElement>('.orb[data-editor-nav="left"]')?.focus();
    wasOpen.current = !collapsed;
  }, [collapsed]);
  if (collapsed)
    return (
      <GlassBoardButton
        className={adding ? 'orb tools adding' : 'orb tools'}
        data-editor-nav="left"
        aria-label={`${adding ? 'Select several' : active.label} tool, show the tools`}
        aria-expanded={false}
        onClick={() => onCollapse(false)}
      >
        <EditorIcon name={adding ? 'several' : active.id} />
      </GlassBoardButton>
    );
  return (
    <nav className="picks pane tools" data-editor-nav="left" aria-label="Tools">
      <div className="icons">{children}</div>
      <GlassBoardButton
        className="navx"
        aria-label="Collapse the tools"
        aria-expanded={true}
        onClick={() => onCollapse(true)}
      >
        <EditorIcon name="up" size={18} />
      </GlassBoardButton>
    </nav>
  );
}

/** Today's `tools` slot: the four tools, each choosing itself. */
export function ToolButtons() {
  const { tool, setTool } = useEditorShell();
  return EDITOR_TOOLS.map(({ id, label }) => (
    <GlassBoardButton
      key={id}
      className="pick"
      data-editor-tool={id}
      aria-label={label}
      aria-pressed={id === tool}
      onClick={() => setTool(id)}
    >
      <EditorIcon name={id} />
    </GlassBoardButton>
  ));
}
