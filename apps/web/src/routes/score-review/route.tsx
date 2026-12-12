import type { ScreenRoute } from '../../app/screen';
import { ScoreReviewScreen } from './ScoreReviewScreen';

export const route: ScreenRoute = {
  path: '/g/:gameId/scores/review',
  element: <ScoreReviewScreen />,
  chrome: 'bare',
  auth: 'required',
};
