import { useEffect, useRef } from 'react';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import type { LocalChange } from '../session-history';
import { useEditorShell } from '../shell';

/**
 * Each change to the arena's layout is one step for Undo and Redo, in line with the changes to the design. Undoing one
 * from another category first opens the category it was made in, so the creator sees what comes back.
 */
export function useArenaUndo(): void {
  const shell = useEditorShell();
  const latest = useRef(shell);
  latest.current = shell;
  const { sessionStore } = shell;
  const watch = shell.editor.arena?.watch;
  useEffect(() => {
    let replaying = false;
    const step = (madeIn = ''): LocalChange<ArenaPlacement[]>['apply'] => {
      return (layout) => {
        const { categories, category, editor, open } = latest.current;
        if (category?.canvas !== 'arena' && categories.some(({ id }) => id === madeIn)) open(madeIn);
        replaying = true;
        try {
          return editor.arena?.edit(() => layout) ?? false;
        } finally {
          replaying = false;
        }
      };
    };
    return watch?.((layout, before) => {
      const { record, rewind } = sessionStore.getState();
      if (replaying) return;
      if (before) void record?.({ before, after: layout, apply: step(latest.current.category?.id) } as LocalChange);
      else void rewind?.(layout);
    });
  }, [sessionStore, watch]);
}
