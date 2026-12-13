import { execFileSync } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { profileManifest } from '../../gm-verify/test/profile-fixture.js';
import { gm, tempDir } from './helpers.js';

it('shows the runnable Deck command in CLI help', async () => {
  const result = await gm(['help', 'verify', 'profile']);
  expect(result.code).toBe(0);
  expect(result.out).toContain('example: gm verify profile deck --game blobs');
});

it('finds a game by slug and reports Mini WebGL incompatibility before requiring a game build', async () => {
  const cwd = tempDir('gm-profile-cli-');
  execFileSync('git', ['init', '--quiet'], { cwd });
  const game = join(cwd, 'games/orbit-console');
  await mkdir(game, { recursive: true });
  await writeFile(join(game, 'gm.manifest.json'), JSON.stringify(profileManifest('webgl2')));
  const output = join(game, 'shots/profile/mini');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'profile-report.json'), '{"verdict":"pass"}');
  const result = await gm(['verify', 'profile', 'mini', '--game', 'orbit-console', '--json'], { cwd });
  expect(result.code).toBe(1);
  expect(JSON.parse(result.out.join('\n'))).toEqual({
    profile: 'mini',
    game: 'orbit-console',
    verdict: 'fail',
    errors: ['orbit-console requires webgl2, unavailable on mini'],
  });
  await expect(access(join(output, 'profile-report.json'))).rejects.toThrow();
});
