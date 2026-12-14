import type { ScreenRoute } from '../../app/screen';
import { EnergyScreen } from '../../features/energy/EnergyScreen';
import { SettingsDevices } from './SettingsDevices';
import { SettingsScreen } from './SettingsScreen';

export const route: ScreenRoute = {
  path: '/settings',
  element: <SettingsScreen />,
  children: [
    { path: 'energy', element: <EnergyScreen /> },
    { path: 'devices', element: <SettingsDevices /> },
  ],
  chrome: 'app',
  auth: 'required',
};
