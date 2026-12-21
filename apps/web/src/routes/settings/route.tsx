import type { ScreenRoute } from '../../app/screen';
import { ResourcesRoute } from './ResourcesRoute';
import { SettingsDevices } from './SettingsDevices';
import { SettingsScreen } from './SettingsScreen';

export const route: ScreenRoute = {
  path: '/settings',
  element: <SettingsScreen />,
  children: [
    { path: 'energy', element: <ResourcesRoute /> },
    { path: 'devices', element: <SettingsDevices /> },
  ],
  chrome: 'app',
  auth: 'required',
};
