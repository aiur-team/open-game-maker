import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const resolve = (path) => fileURLToPath(new URL(path, import.meta.url));
const packageDirectory = resolve('../');
for (const [name, limit] of [
  ['host', 200_000],
  ['player', 250_000],
]) {
  const output = resolve(`../dist/${name}.js`);
  const result = await build({
    absWorkingDir: packageDirectory,
    entryPoints: [`js/${name}/main.ts`],
    alias: {
      '@gm/device-sync/device': resolve('../../device-sync/src/device.ts'),
      '@gm/device-sync/save-qr': resolve('../../device-sync/src/save-qr.ts'),
      '@ogm/contracts/bridge-limits': resolve('../../contracts/src/bridge-limits.ts'),
      '@ogm/contracts/host-buttons': resolve('../../contracts/src/host-buttons.ts'),
    },
    outfile: output,
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    target: 'es2020',
    minify: true,
    metafile: true,
    write: false,
  });
  const illegalInput = Object.keys(result.metafile.inputs).find((name) => /(?:^|[/+])zod(?:[/@]|$)/.test(name));
  if (illegalInput) throw new Error(`The Mini ${name} contains Zod: ${illegalInput}`);
  const bundle = result.outputFiles[0].contents;
  if (bundle.byteLength > limit) throw new RangeError(`The Mini ${name} exceeds ${limit} bytes: ${bundle.byteLength}`);
  await mkdir(resolve('../dist/'), { recursive: true });
  await writeFile(output, bundle);
  console.log(`Mini ${name}: ${bundle.byteLength} bytes, no Zod`);
}
