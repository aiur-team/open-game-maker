import { useCallback, useState } from 'react';

import type { EditorSize } from './size';

export type EditorNav = 'categories' | 'tools' | 'panel' | 'play';

/** What the creator folded away, per screen size. A nav they never touched is missing, and follows the board. */
type NavState = Record<EditorSize, Partial<Record<EditorNav, boolean>>>;

const storageKey = (gameId: string) => `ogm.editor.nav.${gameId}`;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function loadNavState(gameId: string): NavState {
  const state: NavState = { portrait: {}, landscape: {}, desktop: {} };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(gameId)) ?? 'null');
    if (!isRecord(saved)) return state;
    for (const size of ['portrait', 'landscape', 'desktop'] as const) {
      const navs = saved[size];
      if (!isRecord(navs)) continue;
      for (const nav of ['categories', 'tools', 'panel', 'play'] as const) {
        const collapsed = navs[nav];
        if (typeof collapsed === 'boolean') state[size][nav] = collapsed;
      }
    }
  } catch {
    // Device storage is optional; the mounted editor keeps its navs in memory.
  }
  return state;
}

/** Which navs are folded away, remembered per game and screen size. */
export function useNavState(gameId: string, size: EditorSize) {
  const [state, setState] = useState(() => loadNavState(gameId));
  const setCollapsed = useCallback(
    (nav: EditorNav, collapsed: boolean) =>
      setState((current) => {
        const next = { ...current, [size]: { ...current[size], [nav]: collapsed } };
        try {
          localStorage.setItem(storageKey(gameId), JSON.stringify(next));
        } catch {
          // See loadNavState.
        }
        return next;
      }),
    [gameId, size],
  );
  return { collapsed: state[size], setCollapsed };
}
