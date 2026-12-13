import { expectTypeOf, it } from 'vitest';

import type { PickTier } from '../src/assets.js';

it('keeps the browser tier picker compatible with web tier maps', () => {
  expectTypeOf<PickTier>().returns.toEqualTypeOf<'desktop' | 'mobile' | 'low'>();
});
