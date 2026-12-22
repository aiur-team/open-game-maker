import { boot } from '@gm/sdk/core';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';
import manifest from './bridge-game/manifest.json';

/* An SDK game whose cellar holds one skeleton. It shows a second one before it refuses the design. */
const { module } = createCounterGame();

await boot(
  {
    ...module,
    manifest: { ...module.manifest, ...manifest },
    designSchema: DesignDocSchema.partial(),
    controls: [],
    async mount(host, _design, save) {
      const instance = await module.mount(host, { speed: 1, entities: {} }, save);
      return {
        ...instance,
        validatePlacement: () => ({ ok: true }),
        applyDesign(design: Partial<DesignDoc>) {
          const skeletons = Object.keys(design.entities ?? {}).length;
          document.body.textContent = `Skeletons: ${skeletons}`;
          if (skeletons > 1) throw new Error('This cellar holds one skeleton');
          return 'live';
        },
      };
    },
  },
  { hostOrigin: new URL(document.referrer).origin, build: 'test' },
);
// The games host's frame observer reports a real game's first drawn frame; this fixture has no canvas to observe.
window.dispatchEvent(new Event('gm-frame-ready'));
