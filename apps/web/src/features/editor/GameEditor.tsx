import { useState, type ReactNode } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import type { DesignDoc, EditorCommand, GameManifest, PlacementResult } from '@ogm/contracts/browser';

import type { EditorChat } from '../build-chat/context-draft';
import type { ArenaControls } from './arena';
import type { GameFrameController } from './frame';
import type { InstanceCountChange } from './instanceCount';
import { noGame } from './no-game';
import type { PanelChange } from './panel-changes';
import type { EditorSessionState } from './session';
import { EditorShell } from './shell/EditorShell';
import { useSceneSteps } from './tools/scene-steps';
import type { EditorGame } from './UiLibraryPanel';
import './editor.css';

/** The top bar's state. */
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

export type GameEditorProps = EditorChat & {
  gameId: string;
  game?: EditorGame;
  manifest: GameManifest;
  session: EditorSessionState;
  sessionStore: StoreApi<EditorSessionState>;
  bar: EditorBar;
  frame?: GameFrameController;
  /** The arena's surface over the running game, while one of its cards is picked. */
  canvas?: ReactNode;
  /** Where the editor draws over the game. */
  compareRoot?: HTMLElement | null;
  arena?: ArenaControls;
  panelState?: Readonly<Record<string, { visible: boolean; values?: Record<string, unknown> }>>;
  agentEditDisabledReason?: string;
  defaults?: DesignDoc;
  propertyDefaults?: DesignDoc;
  baselineReady?: boolean;
  overrideKeys?: string[];
  liveKeys?: readonly string[];
  baselineError?: string;
  editorSearch?: string;
  suspendEditorPortals?: boolean;
  onPanelAction?(id: string): void;
  onPanelRevert?(changes: readonly PanelChange[]): void;
  onPanelSave?(): void;
  captureLook?(): Promise<string | undefined>;
  onCommand(command: EditorCommand): void;
  /** Several changes as one step for Undo. They are worked out from the design, which may have moved on until they are saved. */
  onCommands(make: (doc: DesignDoc) => readonly EditorCommand[], label: string): void;
  onInstanceCount(change: InstanceCountChange): Promise<PlacementResult>;
  onUndo(): void;
  onRedo(): void;
};

/** What is known only once the game runs and its design can be edited. */
type Later = 'manifest' | 'session' | 'sessionStore';

/** Why the editor the game declares is not here (`parseInbound` in `@gm/host`). */
const editorProblem = ({ editorProblem: problem }: GameManifest) => (typeof problem === 'string' ? problem : undefined);

/**
 * The editor of every game. It shows the categories its build declares; without any, and until they are known, it is
 * Play and the chat.
 */
export function GameEditor({
  manifest,
  session,
  sessionStore,
  ...given
}: Omit<GameEditorProps, Later> & { [K in Later]: GameEditorProps[K] | undefined }) {
  const [nothing] = useState(noGame);
  const isReady = manifest !== undefined && session !== undefined && sessionStore !== undefined;
  const game = isReady ? { manifest, session, sessionStore } : nothing;
  const baselineError = given.baselineError ?? editorProblem(game.manifest);
  const editor = useSceneSteps({ ...given, ...game, baselineError });
  /* The shell opens its first category and a linked scene once, so it starts with those of the game. */
  return <EditorShell key={isReady ? 'game' : 'loading'} {...editor} />;
}
