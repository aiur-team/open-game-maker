import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* A solo SDK game whose saved state moves with its clock: one count per simulation step. A test may set `__run` in the
   game's page: the game then names its count as its run, and may also ask for the pause menu itself when it gets that run
   back, while it is restored or only on its next step, and stands still until the player resumes (#5229). */
const { __run: run } = window as { __run?: 'silent' | 'asks-in-restore' | 'asks-on-step' };
const fixture = createCounterGame();
if (run) Object.assign(fixture.module.manifest, { comeBack: { run: ['counter'] } });
const runtime = await boot(fixture.module, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
const restore = runtime.instance.restore.bind(runtime.instance);
let asks = false;
let waits = false;
const askForMenu = () => {
  waits = true;
  runtime.host.requestPause?.();
};
window.addEventListener('gm-menu-resume', () => (waits = false));
runtime.instance.restore = (save) => {
  restore({ ...save, data: { ...save.data, counter: save.data.counter ?? 0 } });
  if (run === 'asks-in-restore') askForMenu();
  asks = run === 'asks-on-step';
};
runtime.onStep(() => {
  if (asks) askForMenu();
  asks = false;
  if (waits) return;
  const save = runtime.instance.serialize();
  save.data.counter += 1;
  restore(save);
});
Object.assign(window, { __pauseFixture: runtime });
// A game in play says so; a silent game counts as on its menus and comes back without a pause (#4945).
runtime.host.setInPlay(true);
// The games host's frame observer reports a real game's first drawn frame; this fixture draws nothing, so it reports
// its own. Without it the shell keeps the loading layer over the game and, 20 s after ready, reloads the frame as stalled.
window.dispatchEvent(new Event('gm-frame-ready'));
