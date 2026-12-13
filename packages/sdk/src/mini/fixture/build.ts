import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const packageRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('.', import.meta.url));
const outdir = `${packageRoot}/dist/mini-fixture`;

// A synthetic 16×16 green sprite with a 2×3 white glyph and one transparent pixel in its top-left corner.
const png =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAJUlEQVR4nGP4DwEMSh2h/8nBDFADyNJMHQPI1ThqwKgBowagYgBU0gkUvIfrXAAAAABJRU5ErkJggg==';
// A 1×1 GIF served with a .png extension and a valid 513×1 RGBA PNG.
const misnamedGif = 'R0lGODlhAQABAIABAP///wAAACwAAAAAAQABAAACAkQBADs=';
const oversizedPng =
  'iVBORw0KGgoAAAANSUhEUgAAAgEAAAABCAYAAABHeX1IAAAAF0lEQVR4nGP4PwpGwSgYBaNgFIyCEQkAzkb8ZkX93WsAAAAASUVORK5CYII=';

await mkdir(outdir, { recursive: true });
await Promise.all([
  build({
    absWorkingDir: packageRoot,
    entryPoints: ['src/mini/fixture/main.ts'],
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'info',
  }),
  copyFile(`${fixtureRoot}/index.html`, `${outdir}/index.html`),
  copyFile(`${fixtureRoot}/host.html`, `${outdir}/host.html`),
  writeFile(`${outdir}/sprite.png`, Buffer.from(png, 'base64')),
  writeFile(`${outdir}/not-a-png.png`, Buffer.from(misnamedGif, 'base64')),
  writeFile(`${outdir}/oversized.png`, Buffer.from(oversizedPng, 'base64')),
]);
