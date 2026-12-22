import type { ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import { EditorChrome, type EditorChromeProps } from './EditorChrome';
import type { GameFrameController } from './frame';
import type { EditorSessionState } from './session';
import { EditorShell } from './shell/EditorShell';

/** The top bar's state, whichever editor draws it. */
export type EditorBar = {
  disabled: boolean;
  /** The game is running from the editor. */
  playing: boolean;
  onPlay(): void;
  onEdit(): void;
  onRetryArenaClose?(): void;
  saved: string;
  /** Back to the games list. */
  onBack?(): void;
  title?: string;
};

export type GameEditorProps = EditorChromeProps & {
  bar: EditorBar;
  frame?: GameFrameController;
  sessionStore: StoreApi<EditorSessionState>;
  /** The arena surface and entity handles over the running game. */
  canvas?: ReactNode;
};

/** Editor v2 for a game that declares its categories, `[]` included; every other game keeps the v1 editor. */
export function GameEditor(props: GameEditorProps) {
  return props.manifest.editorCategories ? <EditorShell {...props} /> : <EditorChrome {...props} />;
}
