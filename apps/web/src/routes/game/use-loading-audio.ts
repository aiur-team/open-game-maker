import { useEffect, useState, type RefObject } from 'react';
import type { PlayerSettings } from '@ogm/contracts/browser';

import { hostOwnsGameAudio, type GameFrameController, type GameFrameState } from '../../features/editor/frame';
import { useCarriedMusic } from '../../features/editor/carried-music';
import { loadSettings } from '../../features/editor/hud/settings';
import { holdAppMusic, set as setMusic } from '../../lib/sound';

const LOADING_MUSIC_FADE_S = 1.2;
/* Where the app plays the game's sound, a game that makes none on its first screen still lets the loading music go. */
const SILENT_GAME_MS = 4_000;

type Options = {
  holdingList: boolean;
  entryWasHeld: RefObject<boolean>;
  frameController: GameFrameController | undefined;
  gameShown: boolean;
  noBuild: boolean;
  activeStage: unknown;
  frameState: GameFrameState;
  wantsEdit: boolean;
  accessPending: boolean;
  accessFailed: boolean;
  mode: 'edit' | 'play';
  /** The game plays inside the editor, where `mode` stays `edit`. */
  editorPlaying: boolean;
  gameAudioStarted: boolean;
  loadingMusicUrl: string | null;
};

/** The pause menu is there while a game loads, so its Mute silences the loading music too (#3827). */
function useMuted(): boolean {
  const [muted, setMuted] = useState(() => loadSettings().mute);
  useEffect(() => {
    const sync = (event: Event) => setMuted((event as CustomEvent<PlayerSettings>).detail.mute);
    window.addEventListener('ogm:player-settings', sync);
    return () => window.removeEventListener('ogm:player-settings', sync);
  }, []);
  return muted;
}

/** Manage loading music and the handoff to game audio when a frame becomes visible. */
export function useLoadingAudio({
  holdingList,
  entryWasHeld,
  frameController,
  gameShown,
  noBuild,
  activeStage,
  frameState,
  wantsEdit,
  accessPending,
  accessFailed,
  mode,
  editorPlaying,
  gameAudioStarted,
  loadingMusicUrl,
}: Options): void {
  const muted = useMuted();
  /* Until the game that plays in the editor shows, the editor's music goes on. */
  const editing = mode === 'edit' && !(editorPlaying && gameShown);
  const carried = useCarriedMusic();
  /* A loading game has the line to itself: the app's own music downloads wait for its first frame (#4516). */
  const loadingGame = !editing && !gameShown && frameState.bridgeState !== 'error' && !(noBuild && !activeStage);
  useEffect(() => (loadingGame ? holdAppMusic() : undefined), [loadingGame]);
  useEffect(() => {
    if (
      holdingList ||
      !entryWasHeld.current ||
      !frameController ||
      !(gameShown || (noBuild && !activeStage && frameState.bridgeState === 'ready'))
    )
      return;
    entryWasHeld.current = false;
    frameController.releaseEntryAudio?.();
  }, [holdingList, frameController, gameShown, noBuild, activeStage, frameState.bridgeState]);
  useEffect(() => {
    if (holdingList) return;
    if (wantsEdit && (accessPending || accessFailed)) return;
    if (editing) {
      setMusic('editor', LOADING_MUSIC_FADE_S);
      return;
    }
    if (frameState.bridgeState === 'error' || gameAudioStarted || muted) {
      setMusic('off', LOADING_MUSIC_FADE_S);
      return;
    }
    if (!gameShown) {
      setMusic('loading', LOADING_MUSIC_FADE_S, loadingMusicUrl);
      return;
    }
    const timer = setTimeout(() => setMusic('off', LOADING_MUSIC_FADE_S), hostOwnsGameAudio() ? SILENT_GAME_MS : 0);
    return () => clearTimeout(timer);
  }, [
    holdingList,
    wantsEdit,
    accessPending,
    accessFailed,
    editing,
    frameState.bridgeState,
    gameAudioStarted,
    gameShown,
    loadingMusicUrl,
    muted,
  ]);
  useEffect(() => () => setMusic('off'), []);
  useEffect(() => {
    if (mode !== 'edit' || !frameController) return;
    // Keep game effects audible while the editor soundtrack owns the music bus. A frame mounts muted in the editor.
    frameController.setEditorMusicMuted?.(editing || carried, loadSettings());
    return () => frameController.setEditorMusicMuted?.(false, loadSettings());
  }, [carried, editing, frameController, mode, muted]);
}
