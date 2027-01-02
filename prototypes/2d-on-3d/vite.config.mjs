import { fileURLToPath } from 'node:url';

import { gmBuildArtifacts } from '../../packages/sdk/dist/vite/index.js';
import { manifest as starter } from '../../templates/game-2d/src/manifest.ts';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
/* This folder has no packages of its own: the two starters have them. */
const phaserGame = here('../../templates/game-2d/src/main.ts');
const threeGame = here('../../templates/game-3d/src/main.ts');
const fromStarters = {
  name: 'packages-of-the-starters',
  enforce: 'pre',
  resolveId(id, importer) {
    if (!importer?.startsWith(here('./src/')) || !/^[@a-z]/u.test(id)) return null;
    return this.resolve(id, id === 'three' ? threeGame : phaserGame, { skipSelf: true });
  },
};

/** The modes are the 2D starter's. `OGM_PROOF_DIMENSION=3d` builds the one that tells the editor it is a 3D game. */
export default ({ mode }) => {
  const dimension = process.env.OGM_PROOF_DIMENSION === '3d' ? '3d' : '2d';
  return {
    root: here('.'),
    base: './',
    define: {
      __GM_BUILD__: JSON.stringify(mode === 'published' ? 'published' : mode === 'test' ? 'test' : 'draft'),
      __DIMENSION__: JSON.stringify(dimension),
      __GM_SCENERY_ITEMS__: '[]',
    },
    plugins: [
      fromStarters,
      gmBuildArtifacts({
        manifest: { ...starter, id: 'proof-2d-on-3d', title: '2D level on the 3D foundation', dimension },
        /* The level, its asset list and its credits are the 2D starter's files. */
        designDir: here('../../templates/game-2d/design/'),
        assetsLockFile: here('../../templates/game-2d/assets.lock.json'),
        creditsFile: here('../../templates/game-2d/CREDITS.md'),
      }),
    ],
    server: { host: '127.0.0.1' },
    preview: { host: '127.0.0.1' },
  };
};
