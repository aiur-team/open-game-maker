import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const LiveScreen = lazyScreen(() => import('./LiveScreen'), 'LiveScreen');

export const route: ScreenRoute = {
  path: '/live/:slug/:ticket',
  element: <LiveScreen />,
  chrome: 'bare',
  auth: 'required',
};
