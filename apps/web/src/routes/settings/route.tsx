import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const screens = () => import('./screens');
const ResourcesRoute = lazyScreen(screens, 'ResourcesRoute');
const SettingsAgents = lazyScreen(screens, 'SettingsAgents');
const SettingsDevices = lazyScreen(screens, 'SettingsDevices');
const SettingsScreen = lazyScreen(screens, 'SettingsScreen');

export const route: ScreenRoute = {
  path: '/settings',
  element: <SettingsScreen />,
  children: [
    { path: 'energy', element: <ResourcesRoute /> },
    { path: 'devices', element: <SettingsDevices /> },
    { path: 'agents', element: <SettingsAgents /> },
  ],
  chrome: 'app',
  auth: 'required',
};
