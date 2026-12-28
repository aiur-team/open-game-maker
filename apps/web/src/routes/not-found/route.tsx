import type { ScreenRoute } from '../../app/screen';
import { DeadEnd } from '../play/DeadEnd';

/** Every address no other screen claims, in the look of a play link that points nowhere (PlayScreen.tsx). */
function NotFoundScreen() {
  return <DeadEnd>This page doesn’t exist.</DeadEnd>;
}

export const route: ScreenRoute = { path: '/*', element: <NotFoundScreen />, chrome: 'app', auth: 'none' };
