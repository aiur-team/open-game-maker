import type { ScreenRoute } from '../../app/screen';
import { ActivityScreen } from './ActivityScreen';

export const route: ScreenRoute = {
  path: '/all/activity',
  element: <ActivityScreen />,
  chrome: 'app',
  auth: 'required',
};
