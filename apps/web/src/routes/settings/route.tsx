import type { ScreenRoute } from '../../app/screen';
import { ResourcesRoute } from './ResourcesRoute';
import { SettingsAgents } from './SettingsAgents';
import { SettingsDevices } from './SettingsDevices';
import { SettingsScreen } from './SettingsScreen';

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
