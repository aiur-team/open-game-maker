import { useMatch, useSearchParams } from 'react-router';

import { useTellSliceShown } from '../../features/worker-builds/slice-frame';
import { useLoadingAudio } from './use-loading-audio';
import { usePlayKeyboard } from './use-play-keyboard';

/** What the app hands to a game once it is on screen: the sound, and in play the keyboard. */
export function useGameHandoff(options: Parameters<typeof useLoadingAudio>[0]): void {
  const { accessFailed, frameController, frameState, gameShown, holdingList, mode, noBuild } = options;
  const slice = useSearchParams()[0].get('slice') === '1';
  const failed = accessFailed || noBuild || frameState.bridgeState === 'error';
  useTellSliceShown(slice, gameShown || failed);
  const isGameRoute = useMatch('/g/:gameId') !== null;
  useLoadingAudio(options);
  usePlayKeyboard(
    frameController,
    isGameRoute && !holdingList && mode === 'play' && gameShown && frameState.bridgeState !== 'error',
  );
}
