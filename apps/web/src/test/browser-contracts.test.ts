// @vitest-environment node
import { build } from 'esbuild';
import { expect, it } from 'vitest';

const entryPoints = [
  '@ogm/contracts/browser',
  '@ogm/contracts/browser/assets',
  '@ogm/contracts/browser/creation',
  '@ogm/contracts/browser/editor',
  '@ogm/contracts/browser/game',
  '@ogm/contracts/browser/multiplayer',
  '@ogm/contracts/browser/platform',
];

it('bundles every browser contract entry point without Node dependencies', async () => {
  const result = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints,
    outdir: 'browser-contracts',
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });

  expect(result.outputFiles).toHaveLength(entryPoints.length);
});
