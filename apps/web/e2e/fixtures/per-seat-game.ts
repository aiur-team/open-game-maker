import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

const fixture = createCounterGame();
fixture.module.manifest.net = { authority: 'per-seat', maxSeats: 2 };
const mount = fixture.module.mount;
fixture.module.mount = async (...args) => {
  const instance = await mount(...args);
  return {
    ...instance,
    net: {
      ...instance.net,
      capture: () => ({ tick: 0, state: {} }),
      restore: () => undefined,
      digest: () => [0],
    },
  };
};

const runtime = await boot(fixture.module, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
Object.assign(window, { __pauseFixture: runtime });
// This fixture draws nothing, so it reports its own first frame, as solo-sdk-game.ts does. Without it the shell reloads
// the frame as stalled 20 s after ready, and a run slowed by a busy CPU loses its room session mid-pause (#3352).
window.dispatchEvent(new Event('gm-frame-ready'));
