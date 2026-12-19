import type { ScreenRoute } from '../../app/screen';
import { AccountScreen } from '../settings/AccountScreen';

/* Account is a settings page: the app chrome keeps the menu at top right (Kevin 12-18). */
export const route: ScreenRoute = {
  path: '/settings/account',
  element: <AccountScreen />,
  chrome: 'app',
  auth: 'required',
};
