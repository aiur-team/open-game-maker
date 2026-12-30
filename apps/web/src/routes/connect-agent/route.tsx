import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const ConnectAgentScreen = lazyScreen(() => import('./ConnectAgentScreen'), 'ConnectAgentScreen');

export const route: ScreenRoute = {
  path: '/connect/agent',
  element: <ConnectAgentScreen />,
  chrome: 'bare',
  auth: 'required',
};
