import { useMemo } from 'react';

import type { GameManifest } from '@ogm/contracts/browser';

import { useEditorAhead } from './lazy-editor';
import { usesEditorShell } from './shell/uses-shell';

/** Whether this game gets Editor v2. Fetches the editor's script once the game is edited, or `mayEdit` next. */
export function useEditorKind(manifest: GameManifest | undefined, editing: boolean, mayEdit: boolean): boolean {
  useEditorAhead(editing || mayEdit);
  return useMemo(() => usesEditorShell(manifest), [manifest]);
}
