import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const ActivityScreen = lazyScreen(() => import('./ActivityScreen'), 'ActivityScreen');

export const route: ScreenRoute = {
  path: '/all/activity',
  element: <ActivityScreen />,
  chrome: 'app',
  auth: 'required',
};
