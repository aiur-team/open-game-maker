import type { ScreenRoute } from '../../app/screen';
import { SupportedGamesScreen } from './SupportedGamesScreen';

export const route: ScreenRoute = {
  path: '/all/supported-games',
  element: <SupportedGamesScreen />,
  chrome: 'app',
  auth: 'required',
};
