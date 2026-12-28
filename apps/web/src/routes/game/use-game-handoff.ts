import { useMatch } from 'react-router';

import { useLoadingAudio } from './use-loading-audio';
import { usePlayKeyboard } from './use-play-keyboard';

/** What the app hands to a game once it is on screen: the sound, and in play the keyboard. */
export function useGameHandoff(options: Parameters<typeof useLoadingAudio>[0]): void {
  const { frameController, frameState, gameShown, holdingList, mode } = options;
  const isGameRoute = useMatch('/g/:gameId') !== null;
  useLoadingAudio(options);
  usePlayKeyboard(
    frameController,
    isGameRoute && !holdingList && mode === 'play' && gameShown && frameState.bridgeState !== 'error',
  );
}
