import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const entry = {
  id: 't3:blobs/loading/portrait',
  sha256: 'a'.repeat(64),
  path: 'source-assets/loading/portrait.png',
  source: 'blob',
  license: 'LicenseRef-made-by-agent',
  rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
  added: '2026-12-04',
};

function game(derivedFrom: string): string {
  const cwd = tempDir();
  writeFileSync(
    join(cwd, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'chunky-low-poly', pov: 'iso', assets: [] }),
  );
  writeFileSync(
    join(cwd, 'loading-assets.json'),
    JSON.stringify({ assets: [{ ...entry, phase: 'boot', derived_from: [derivedFrom] }] }),
  );
  return cwd;
}

/* open-games #1427 merged on green with this id in loading-assets.json, then every Blobs publish failed (#2028). */
it('fails a staged manifest with a bad lock id the way gm publish does, offline', async () => {
  const bad = game('t1:pixelfrog-tiny-swords@2026-11-27');
  for (const argv of [
    ['check', 'manifests'],
    ['check', 'assets'],
  ]) {
    const result = await gm(argv, { cwd: bad });
    expect(result.code).toBe(1);
    const err = result.err.join('\n');
    expect(err).toContain('cannot stage game assets: ');
    expect(err).toContain('invalid lock asset id');
  }
  expect(
    await gm(['check', 'manifests'], { cwd: game('t1:pixelfrog-tiny-swords/loading/art.png@2026-11-27') }),
  ).toEqual({ code: 0, out: [], err: [] });
});
