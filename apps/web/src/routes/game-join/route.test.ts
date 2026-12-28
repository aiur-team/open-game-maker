import { RESERVED_GAME_SLUGS } from '@ogm/contracts/browser';
import { matchRoutes } from 'react-router';
import { expect, it } from 'vitest';

import { screenRouteObjects } from '../../app/router';

const screen = (path: string) => matchRoutes(screenRouteObjects, path)?.[0]?.route.path;

it('opens a room link under any game, and takes no address from another screen', () => {
  expect(screen('/castle-game/join/12bc34')).toBe('/:slug/join/:inviteToken');
  expect(screen('/join/12bc34')).toBe('/join/:inviteToken?');
  expect(screen('/castle-game/play')).toBe('/:slug');
  expect(screen('/castle-game/review/12')).toBe('/:slug');
  expect(screen('/play/join')).toBe('/play/:ref');
  expect(screen('/g/join/play')).toBe('/g/:gameId/play');
  expect(screen('/admin/builds/join')).toBe('/admin');
  // A game called "Join" gets another slug, so `/join/join/<code>` is nobody's link.
  expect(RESERVED_GAME_SLUGS.has('join')).toBe(true);
});
