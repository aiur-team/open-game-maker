import type { ScreenRoute } from '../../app/screen';
import { GamesBackdrop } from './GamesBackdrop';
import { GamesScreen } from './GamesScreen';
import { SupportedGamesEntry } from '../supported-games/SupportedGamesScreen';

// The library lives at `/all`; `/games` is only a redirect to it (#513).
export const route: ScreenRoute = {
  path: '/all',
  element: (
    <>
      <GamesBackdrop />
      <SupportedGamesEntry />
      <GamesScreen />
    </>
  ),
  chrome: 'app',
  auth: 'required',
};
