import type { ScreenRoute } from '../../app/screen';
import { lazyScreen } from '../../app/lazy-screen';

const ReviewPlayTestScreen = lazyScreen(() => import('./screen'), 'ReviewPlayTestScreen');

export const route: ScreenRoute = {
  path: '/g/:gameId/review-play-test',
  element: <ReviewPlayTestScreen />,
  chrome: 'bare',
  auth: 'required',
};
