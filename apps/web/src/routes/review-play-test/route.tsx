import type { ScreenRoute } from '../../app/screen';
import { ReviewPlayTestScreen } from './screen';

export const route: ScreenRoute = {
  path: '/g/:gameId/review-play-test',
  element: <ReviewPlayTestScreen />,
  chrome: 'bare',
  auth: 'required',
};
