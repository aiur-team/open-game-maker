import { useEffect, useRef } from 'react';

import { selectPieces, useOpenMap } from '../map/open-map';
import { useEditorShell } from '../shell';
import { useArenaUndo } from './arena-undo';
import { CanvasTools } from './CanvasTools';
import { useSelect } from './placed-things';
import { usePlayFrom, usePlayFromEnds } from './play-from';

/** The four tools' canvas in a game with things to place: over the running game, or over the open map scene. */
export function Canvas() {
  const shell = useEditorShell();
  const { categories, category, editor, playing } = shell;
  const onMap = useOpenMap((open) => open.map !== undefined);
  useArenaUndo();
  useSelectionPerCategory();
  usePlayFromEnds(usePlayFrom(shell));
  if (!categories.some(({ canvas }) => canvas) || (category?.canvas === 'scene' && !onMap)) return editor.canvas;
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
    selectPieces([]);
    if (editor.session.selection.length) select([]);
  });
}
