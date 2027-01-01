import type { ScreenRoute } from '../../app/screen';
import { lazyScreen } from '../../app/lazy-screen';

const ConnectGitHubScreen = lazyScreen(() => import('./ConnectGitHubScreen'), 'ConnectGitHubScreen');

export const route: ScreenRoute = {
  path: '/connect/github',
  element: <ConnectGitHubScreen />,
  chrome: 'bare',
  auth: 'required',
};
