import { useEffect, type RefObject } from 'react';
import { hostOwnsGameAudio, type GameFrameController, type GameFrameState } from '../../features/editor/frame';
import { loadSettings } from '../../features/editor/hud/settings';
import { set as setMusic } from '../../lib/sound';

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
  gameAudioStarted: boolean;
  loadingMusicUrl: string | null;
};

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
  gameAudioStarted,
  loadingMusicUrl,
}: Options): void {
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
    if (mode === 'edit') {
      setMusic('editor', LOADING_MUSIC_FADE_S);
      return;
    }
    if (frameState.bridgeState === 'error' || gameAudioStarted) {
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
    mode,
    frameState.bridgeState,
    gameAudioStarted,
    gameShown,
    loadingMusicUrl,
  ]);
  useEffect(() => () => setMusic('off'), []);
  useEffect(() => {
    if (mode !== 'edit' || !frameController) return;
    // Keep game effects audible while the editor soundtrack owns the music bus.
    frameController.setEditorMusicMuted?.(true, loadSettings());
    return () => frameController.setEditorMusicMuted?.(false, loadSettings());
  }, [frameController, mode]);
}
