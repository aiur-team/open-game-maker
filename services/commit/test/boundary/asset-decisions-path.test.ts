import { expect, it } from 'vitest';

import { isGameAllowlistPath } from '../../src/boundary/allowlist-path.js';

it('admits only the current game’s asset decision file', () => {
  expect(isGameAllowlistPath('docs/castle/assets.decisions.json', 'games/castle')).toBe(true);
  expect(isGameAllowlistPath('docs/other/assets.decisions.json', 'games/castle')).toBe(false);
});
