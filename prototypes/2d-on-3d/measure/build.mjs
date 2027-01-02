/* Builds what measure.mjs compares, into a folder: node prototypes/2d-on-3d/measure/build.mjs <folder> */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from '../../../templates/game-2d/node_modules/vite/dist/node/index.js';
import { withChart } from './chart.mjs';

const out = resolve(process.argv[2] ?? 'missing');
const proof = fileURLToPath(new URL('../', import.meta.url));
const starter = (name) => fileURLToPath(new URL(`../../../templates/${name}/`, import.meta.url));

const make = (name, root, configFile, mode, plugins = []) =>
  build({
    root,
    configFile,
    mode,
    plugins,
    logLevel: 'error',
    build: { outDir: resolve(out, name), emptyOutDir: true },
  });

for (const mode of ['published', 'draft', 'test']) {
  await make(`2d-${mode}`, starter('game-2d'), `${starter('game-2d')}vite.config.ts`, mode);
  await make(`proof-${mode}`, proof, `${proof}vite.config.mjs`, mode);
}
await make('2d-chart', starter('game-2d'), `${starter('game-2d')}vite.config.ts`, 'test', [withChart]);
await make('proof-chart', proof, `${proof}vite.config.mjs`, 'test', [withChart]);
/* The same proof, but it tells the editor that it is a 3D game. */
process.env.OGM_PROOF_DIMENSION = '3d';
await make('proof-as-3d-draft', proof, `${proof}vite.config.mjs`, 'draft');
