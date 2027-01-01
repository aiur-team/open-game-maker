import type { ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import type { DesignDoc, EditorCommand } from '@ogm/contracts/browser';

import { EditorChrome, type EditorChromeProps } from './EditorChrome';
import type { GameFrameController } from './frame';
import type { EditorSessionState } from './session';
import { EditorShell } from './shell/EditorShell';
import { useSceneSteps } from './tools/scene-steps';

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
  /** Several changes as one step for Undo. They are worked out from the design, which may have moved on until they are saved. */
  onCommands(make: (doc: DesignDoc) => readonly EditorCommand[], label: string): void;
  /** The arena surface and entity handles over the running game. */
  canvas?: ReactNode;
};

/** Why the editor the game declares is not here (`parseInbound` in `@gm/host`). */
const editorProblem = ({ manifest }: GameEditorProps) =>
  typeof manifest.editorProblem === 'string' ? manifest.editorProblem : undefined;

export function GameEditor({ shell, ...given }: GameEditorProps & { shell: boolean }) {
  const props = { ...given, baselineError: given.baselineError ?? editorProblem(given) };
  const editor = useSceneSteps(props);
  return shell ? <EditorShell {...editor} /> : <EditorChrome {...props} />;
}
