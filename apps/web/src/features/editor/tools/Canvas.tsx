import { useEffect, useRef } from 'react';

import { useEditorShell } from '../shell';
import { useArenaUndo } from './arena-undo';
import { CanvasTools, useSelect } from './CanvasTools';

/** Over the running game: the four tools' canvas in a game with things to place, and today's for a map scene. */
export function Canvas() {
  const { categories, category, editor, playing } = useEditorShell();
  useArenaUndo();
  useSelectionPerCategory();
  if (category?.canvas === 'scene' || !categories.some(({ canvas }) => canvas)) return editor.canvas;
  return playing ? null : <CanvasTools key={category?.id} />;
}

/** What was selected is not in the next category. */
function useSelectionPerCategory() {
  const { category, editor } = useEditorShell();
  const select = useSelect();
  const left = useRef(category?.id);
  useEffect(() => {
    if (left.current === category?.id) return;
    left.current = category?.id;
    if (editor.session.selection.length) select([]);
  });
}
