import type { ScreenRoute } from '../../app/screen';
import { ExternalGameScreen } from './ExternalGameScreen';

export const route: ScreenRoute = {
  path: '/all/game/:gameId/source',
  element: <ExternalGameScreen />,
  chrome: 'bare',
  auth: 'required',
};
