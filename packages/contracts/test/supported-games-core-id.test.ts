import { expect, it } from 'vitest';
import { SupportedGamesCatalog } from '../src/supported-games.js';

it('accepts the version of an all-digit core commit id that starts with 0', () => {
  const shim = {
    package: '@gm/sdk',
    entry: '@gm/sdk',
    version: '0.0.0-core.g004297766747',
    coreRevision: '004297766747'.padEnd(40, 'a'),
  };
  const shims = SupportedGamesCatalog.shape.games.element.shape.releases.element.shape.shims;
  expect(shims.safeParse([shim]).success).toBe(true);
  expect(shims.safeParse([{ ...shim, version: '0.0.0-core.g104297766747' }]).success).toBe(false);
});
