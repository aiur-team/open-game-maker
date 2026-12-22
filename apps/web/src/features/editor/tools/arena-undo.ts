import { useEffect, useRef } from 'react';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import type { LocalChange } from '../session-history';
import { useEditorShell } from '../shell';

/**
 * Each change to the arena's layout is one step for Undo and Redo, in line with the changes to the design. While the
 * arena is closed, undoing one opens the category it was made in, so the creator sees what comes back.
 */
export function useArenaUndo(): void {
  const shell = useEditorShell();
  const latest = useRef(shell);
  latest.current = shell;
  const { sessionStore } = shell;
  const watch = shell.editor.arena?.watch;
  useEffect(() => {
    let replaying = false;
    const step = (before: ArenaPlacement[], after: ArenaPlacement[]): LocalChange<ArenaPlacement[]> => {
      const madeIn = latest.current.category?.id;
      return {
        before,
        after,
        apply(layout) {
          const { category, editor, open } = latest.current;
          replaying = true;
          const applied = editor.arena?.edit(() => layout) ?? false;
          replaying = false;
          if (applied && !editor.arena?.active && madeIn && madeIn !== category?.id) open(madeIn);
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
}
