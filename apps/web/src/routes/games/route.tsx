import { useCallback } from 'react';

import type { ScreenRoute } from '../../app/screen';
import { loadWindows } from '../../app/windows';
import { useCapability } from '../../lib/api/capability';
import { GameScreen } from '../game/lazy-game-screen';
import { GamesBackdrop } from './GamesBackdrop';
import { GamesScreen } from './GamesScreen';

function Library() {
  const creator = useCapability().data?.capability === 'creator';
  // Play and Edit open the game screen next, and a creator the menu's windows, so their scripts follow the pictures.
  const fetchNext = useCallback(() => {
    void GameScreen.load().catch(() => {});
    if (creator) void loadWindows().catch(() => {});
  }, [creator]);
  return (
    <>
      <GamesBackdrop />
      <GamesScreen onPictures={fetchNext} />
    </>
  );
}

// The library lives at `/all`; `/games` is only a redirect to it (#513).
export const route: ScreenRoute = {
  path: '/all',
  element: <Library />,
  chrome: 'app',
  auth: 'required',
};
