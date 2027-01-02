import { boot } from '@gm/sdk/core';
import { DesignDocSchema, type DesignDoc, type GameManifest } from '@ogm/contracts/browser';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/* An SDK game whose cellar holds one skeleton. It shows a second one before it refuses the design. */
const { module } = createCounterGame();
/** What the editor sees of the game is the spec's. */
const { controls = [], editorCategories } = (await (await fetch('./manifest.json')).json()) as GameManifest;

await boot(
  {
    ...module,
    manifest: Object.assign({ ...module.manifest, editorCategories }, { controls }),
    designSchema: DesignDocSchema.partial(),
    controls,
    async mount(host, _design, save) {
      const instance = await module.mount(host, { speed: 1, entities: {} }, save);
      return {
        ...instance,
        applyDesign(design: Partial<DesignDoc>) {
          const skeletons = Number(design.globals?.['cellar.skeletons'] ?? 0);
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
