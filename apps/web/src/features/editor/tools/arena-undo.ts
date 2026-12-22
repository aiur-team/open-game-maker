import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import type { LocalChange } from '../session-history';
import { useEditorShell, type EditorLeaf, type EditorShell } from '../shell';

/** The open chip, as `open` takes it. */
function placeOf({ category, subcategory }: EditorShell): Parameters<EditorShell['open']> | undefined {
  if (!category || !subcategory) return undefined;
  const group = category.subcategories.find(
    (entry) => entry.kind === 'group' && (entry.subcategories as EditorLeaf[]).includes(subcategory),
  );
  return group ? [category.id, group.id, subcategory.id] : [category.id, subcategory.id];
}

/**
 * Each change to the arena's layout is one step for Undo and Redo, in line with the changes to the design. While the
 * arena is closed, undoing one opens the chip it was made in, so the creator sees what comes back.
 */
export function useArenaUndo(): void {
  const shell = useEditorShell();
  const latest = useRef(shell);
  latest.current = shell;
  const { sessionStore } = shell;
  const { arena } = shell.editor;
  const watch = arena?.watch;
  useEffect(() => {
    let replaying = false;
    const step = (before: ArenaPlacement[], after: ArenaPlacement[]): LocalChange<ArenaPlacement[]> => {
      const madeIn = placeOf(latest.current);
      return {
        before,
        after,
        apply(layout) {
          const { editor, open } = latest.current;
          /* First, because leaving another place of the arena closes it. */
          if (madeIn && editor.arena?.available && !editor.arena.active) flushSync(() => open(...madeIn));
          replaying = true;
          const applied = editor.arena?.edit(() => layout) ?? false;
          replaying = false;
          return applied;
        },
      };
    };
    return watch?.((layout, before) => {
      if (replaying) return;
      const { record, rewind } = sessionStore.getState();
      if (before) void record?.(step(before, layout));
      else void rewind?.(layout);
    });
  }, [sessionStore, watch]);

  /* A multiplayer room has no arena, and its steps would hold up the ones to the design that are behind them. */
  const inRoom = arena && !arena.available && !arena.pending;
  useEffect(() => {
    if (inRoom) void sessionStore.getState().rewind?.(undefined);
  }, [inRoom, sessionStore]);
}
