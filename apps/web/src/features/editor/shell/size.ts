import { useSyncExternalStore } from 'react';

/** An upright phone has the bottom drawer; a phone on its side and wide screens have the right panel. */
export type EditorSize = 'portrait' | 'landscape' | 'desktop';

const desktop = '(min-width: 1024px)';
const landscape = '(orientation: landscape)';

const matches = (query: string) => window.matchMedia?.(query).matches ?? false;
const read = (): EditorSize => (matches(desktop) ? 'desktop' : matches(landscape) ? 'landscape' : 'portrait');

function subscribe(notify: () => void) {
  const queries = [desktop, landscape].flatMap((query) => window.matchMedia?.(query) ?? []);
  for (const query of queries) query.addEventListener('change', notify);
  return () => {
    for (const query of queries) query.removeEventListener('change', notify);
  };
}

export const useEditorSize = (): EditorSize => useSyncExternalStore(subscribe, read);
