import type { ScreenRoute } from '../../app/screen';
import { GameScreen } from '../game/lazy-game-screen';
import { GamesBackdrop } from './GamesBackdrop';
import { GamesScreen } from './GamesScreen';
import { picturesShown } from './pictures-there';
import { AfterPictures } from './warmTrailers';

// Play and Edit open the game screen next, so its script follows the list's pictures.
function fetchGameScreen() {
  picturesShown();
  void GameScreen.load().catch(() => {});
}

// The library lives at `/all`; `/games` is only a redirect to it (#513).
export const route: ScreenRoute = {
  path: '/all',
  element: (
    <>
      <GamesBackdrop />
      <AfterPictures value={fetchGameScreen}>
        <GamesScreen />
      </AfterPictures>
    </>
  ),
  chrome: 'app',
  auth: 'required',
};
