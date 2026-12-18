import type { ScreenRoute } from '../../app/screen';
import { AccountScreen } from '../settings/AccountScreen';

/* The Account board has a Back orb and no menu, so it runs without the app chrome. */
export const route: ScreenRoute = {
  path: '/settings/account',
  element: <AccountScreen />,
  chrome: 'bare',
  auth: 'required',
};
