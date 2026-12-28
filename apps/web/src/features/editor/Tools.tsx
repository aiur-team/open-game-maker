import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { GameManifest } from '@ogm/contracts/browser';

import { GlassEditorPicks, GlassOrb } from '../../components/glass';
import { EditorIcon } from './shell/icons';

type Tool = GameManifest['tools'][number];

const TOOLS = {
  select: { label: 'Select', icon: 'select' },
  place: { label: 'Place', icon: 'plus' },
  brush: { label: 'Brush', icon: 'brush' },
  sculpt: { label: 'Sculpt', icon: 'edit' },
  erase: { label: 'Erase', icon: 'trash' },
  path: { label: 'Path', icon: 'route' },
} as const satisfies Record<Tool, object>;

/** The game's tools, in a bar at the left of the game. `children` are more buttons under them. */
export function ToolBar({
  tools,
  active,
  onTool,
  children,
}: {
  tools: readonly Tool[];
  active: string;
  onTool(tool: Tool): void;
  children?: ReactNode;
}) {
  if (tools.length === 0 && !children) return null;
  return (
    <GlassEditorPicks label="Tools" className="editor-tool-bar">
      {tools.map((tool) => (
        <GlassOrb
          key={tool}
          className="ogm-editor-pick"
          aria-label={TOOLS[tool].label}
          pressed={tool === active}
          onClick={() => onTool(tool)}
        >
          <EditorIcon name={TOOLS[tool].icon} size={20} />
        </GlassOrb>
      ))}
      {children}
    </GlassEditorPicks>
  );
}

/** Undo and Redo, in the place the top bar keeps for them (`EditPlayBar`). */
export function TopHistory({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}) {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setBar(document.getElementById('studio-editor-history')), []);
  if (!bar) return null;
  return createPortal(
    <>
      <GlassOrb size="sm" aria-label="Undo" disabled={!canUndo} onClick={onUndo}>
        <EditorIcon name="undo" size={20} />
      </GlassOrb>
      <GlassOrb size="sm" aria-label="Redo" disabled={!canRedo} onClick={onRedo}>
        <EditorIcon name="redo" size={20} />
      </GlassOrb>
    </>,
    bar,
  );
}
