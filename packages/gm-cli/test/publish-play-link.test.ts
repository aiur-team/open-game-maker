import { expect, it } from 'vitest';

import { playLink } from '../src/publish-request.js';

const answer = { buildId: 'build_1', buildPath: '/castle-game/build/12bc34' };

it('prints the short link of the build, or the long one of an older API', () => {
  expect(playLink('https://app.example.test/', 'g_1', answer)).toBe(
    'https://app.example.test/castle-game/build/12bc34',
  );
  expect(playLink('https://app.example.test', 'g_1', { buildId: 'build_1' })).toBe(
    'https://app.example.test/g/g_1?build=build_1',
  );
  expect(playLink(undefined, 'g_1', answer)).toBe('/castle-game/build/12bc34');
});
