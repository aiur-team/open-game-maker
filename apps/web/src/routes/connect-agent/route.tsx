import type { ScreenRoute } from '../../app/screen';
import { ConnectAgentScreen } from './ConnectAgentScreen';

export const route: ScreenRoute = {
  path: '/connect/agent',
  element: <ConnectAgentScreen />,
  chrome: 'bare',
  auth: 'required',
};
