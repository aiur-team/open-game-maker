import { expect, it } from 'vitest';

import type { MountGameFrameOptions } from './frame';
import { frameCapabilities } from './frame-capabilities';

// What a game may report in play would be stored about its players. Only the editor's chat reads how a fight ended.
it('takes reports of fights beside the editor, and none in play', () => {
  const offered = (runOptions: boolean) => frameCapabilities({ runOptions } as MountGameFrameOptions);
  expect(offered(false)).toContain('events.analytics');
  expect(offered(true)).not.toContain('events.analytics');
});
