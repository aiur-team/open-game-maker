import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* A solo SDK game whose saved state moves with its clock: one count per simulation step. */
const fixture = createCounterGame();
const runtime = await boot(fixture.module, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
runtime.onStep(() => {
  const save = runtime.instance.serialize();
  save.data.counter += 1;
  runtime.instance.restore(save);
});
Object.assign(window, { __pauseFixture: runtime });
// The games host's frame observer reports a real game's first drawn frame; this fixture draws nothing, so it reports
// its own. Without it the shell keeps the loading layer over the game and, 20 s after ready, reloads the frame as stalled.
window.dispatchEvent(new Event('gm-frame-ready'));
