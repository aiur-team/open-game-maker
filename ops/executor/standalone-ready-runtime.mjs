import { constants, cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Stage only trusted boot-check code and its browser libraries, outside the game's source tree. */
export function stageReadyRuntime(scratch) {
  const runtime = join(scratch, 'ready-runtime');
  const modules = join(runtime, 'node_modules');
  mkdirSync(modules, { recursive: true, mode: 0o700 });
  const verifyRequire = createRequire(new URL('../../packages/gm-verify/package.json', import.meta.url));
  const playwright = dirname(verifyRequire.resolve('playwright/package.json'));
  const playwrightRequire = createRequire(join(playwright, 'package.json'));
  const core = dirname(playwrightRequire.resolve('playwright-core/package.json'));
  for (const [name, source] of [
    ['playwright', playwright],
    ['playwright-core', core],
  ])
    cpSync(source, join(modules, name), { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE });
  const entry = join(runtime, 'trusted-ready.mjs');
  const require = createRequire(new URL('../../packages/gm-cli/package.json', import.meta.url));
  require('esbuild').buildSync({
    entryPoints: [fileURLToPath(new URL('./standalone-ready.mjs', import.meta.url))],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    external: ['playwright'],
    logLevel: 'silent',
  });
  return { runtime, entry };
}
