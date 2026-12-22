import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { run, type RunOptions } from '../src/cli.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

export { blenderOptIn } from './blender-opt-in.js';

const FIXTURE = fileURLToPath(new URL('../../asset-cards/test/fixtures/library', import.meta.url));

export function tempDir(prefix = 'gm-cli-'): string {
  return testTempDir(prefix);
}

/** A 32x32 PNG of one colour. */
export function flat(color: string): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 32, channels: 3, background: color } })
    .png()
    .toBuffer();
}

/** A writable copy of the asset-cards fixture library. */
export function library(): string {
  const root = tempDir('gm-lib-');
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

export async function gm(
  argv: string[],
  options: RunOptions = {},
): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const cwd = options.cwd ?? tempDir();
  const env = options.env ?? {};
  const code = await run(argv, {
    ...options,
    cwd,
    /* Each test repo keeps its own asset cache unless the test names one, so tests never touch the host's shared cache. */
    env:
      'GM_ASSET_CACHE_DIR' in env || 'XDG_CACHE_HOME' in env
        ? env
        : { ...env, GM_ASSET_CACHE_DIR: join(cwd, '.gm/cache/assets') },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err };
}

/** The parts of a fake browser context that a test does not look at. */
export const quietContext = {
  on: () => {},
  addCookies: async () => {},
  addInitScript: async () => {},
  grantPermissions: async () => {},
  route: async () => {},
};

/** `openQaContext` for a fake browser: its own context, without a kept cache. */
export const openFakeContext = async (browser: { newContext(): Promise<unknown> }) => ({
  context: await browser.newContext(),
  cache: 'off',
  blockWrites: async () => {},
});
