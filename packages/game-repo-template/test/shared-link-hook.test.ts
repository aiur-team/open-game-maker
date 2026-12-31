import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, expect, it } from 'vitest';

import { readTemplate } from '../src/files.js';

const game = mkdtempSync(join(tmpdir(), 'ogm-link-hook-'));
afterAll(() => rmSync(game, { recursive: true, force: true }));

it('does not call a workspace clean while a shared package in it is a local build', () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: game, encoding: 'utf8' }).trim();
  writeFileSync(join(game, 'package.json'), '{}\n');
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'game');
  const script = `${readTemplate('build-integrity.sh')}\nroot=$PWD workspace_root=$PWD sha=$(git rev-parse HEAD); source_clean "$@"`;
  const clean = (...args: string[]) =>
    spawnSync('bash', ['-c', script, 'hook', ...args], { cwd: game, encoding: 'utf8' });
  expect(clean()).toMatchObject({ status: 0 });
  const stray = join(game, 'node_modules/@gm/pack-example');
  mkdirSync(stray, { recursive: true });
  writeFileSync(join(game, '.git/info/exclude'), 'node_modules/\n');
  expect(clean()).toMatchObject({ status: 0 });
  writeFileSync(join(stray, '.gm-shared-link'), '');
  expect(clean()).toMatchObject({ status: 1, stderr: expect.stringContaining('run gm shared unlink') });
  rmSync(join(stray, '.gm-shared-link'));
  mkdirSync(join(game, '.git/ogm-shared-links'));
  /* The hook asks before it builds and again before it uploads. */
  for (const args of [[], ['built']])
    expect(clean(...args)).toMatchObject({ status: 1, stderr: expect.stringContaining('run gm shared unlink') });
});
