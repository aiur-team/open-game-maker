import { boot } from '@gm/sdk/core';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* A game that takes touches on its picture, with one button of its set right below the app's Menu button. */
const { module } = createCounterGame();
const button = { icon: 'attack' as const, behavior: 'tap' as const };
const inputs = {
  actions: { move: 'stick' as const, fire: 'button' as const, attack: 'button' as const },
  controls: {
    gameplay: {
      layout: 'stick' as const,
      stick: 'move',
      touchEvents: true,
      buttons: [
        { ...button, action: 'attack', label: 'Attack' },
        { ...button, action: 'fire', label: 'Fire potion', position: 'mid-right' as const },
      ],
    },
  },
};
const runtime = await boot(
  { ...module, manifest: { ...module.manifest, inputs } },
  { hostOrigin: new URL(document.referrer).origin, build: 'test' },
);
runtime.host.setInPlay(true);
// The games host's frame observer reports a real game's first drawn frame; this fixture draws nothing and reports it.
window.dispatchEvent(new Event('gm-frame-ready'));
