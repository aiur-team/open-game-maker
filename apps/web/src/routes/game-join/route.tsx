import type { ScreenRoute } from '../../app/screen';
import { JoinScreen } from '../join/route';

/** A room's link. The code alone names the room, so a link from before the game's new name still opens it. */
export const route: ScreenRoute = {
  path: '/:slug/join/:inviteToken',
  element: <JoinScreen />,
  chrome: 'bare',
  auth: 'required',
};
