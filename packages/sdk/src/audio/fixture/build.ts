import { mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const packageRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('.', import.meta.url));
const outdir = `${packageRoot}/dist/audio-fixture`;

await mkdir(outdir, { recursive: true });
await build({
  absWorkingDir: packageRoot,
  entryPoints: { main: 'src/audio/fixture/index.ts', imported: 'src/audio/fixture/imported.ts' },
  chunkNames: 'chunks/[name]-[hash]',
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  logLevel: 'info',
});
await Promise.all(
  ['index.html', 'imported.html', 'sine.mp3', 'song.example.json', 'hello.opus', 'hello.alignment.json'].map((name) =>
    copyFile(`${fixtureRoot}/${name}`, `${outdir}/${name}`),
  ),
);
