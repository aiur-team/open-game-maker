import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const packageRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('.', import.meta.url));
const outdir = `${packageRoot}/dist/looks-fixture`;

await mkdir(outdir, { recursive: true });
await Promise.all([
  build({
    absWorkingDir: packageRoot,
    entryPoints: ['src/looks/fixture/game.ts', 'src/looks/fixture/host.ts'],
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'info',
  }),
  copyFile(`${fixtureRoot}/game.html`, `${outdir}/game.html`),
  copyFile(`${fixtureRoot}/index.html`, `${outdir}/index.html`),
]);
