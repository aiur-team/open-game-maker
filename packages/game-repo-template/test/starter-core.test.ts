import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { renderRepoTemplate } from '../src/index.js';

const ctx = { gameId: 'g_01J', owner: 'everdred-games', visibility: 'private' } as const;

it('takes the starter from the core commit whose packages the game gets, not from this checkout (#5211)', () => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-starter-core-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: root }).toString();
  const source = join(root, 'templates/game-2d/src/state.ts');
  mkdirSync(join(root, 'templates/game-2d/src'), { recursive: true });
  git('init', '-q');
  writeFileSync(source, 'fits the pinned core');
  git('add', '.');
  git('commit', '-qm', 'pinned');
  const pinned = git('rev-parse', 'HEAD').trim();
  writeFileSync(source, "import { fall } from '@gm/sdk/motion';");
  git('commit', '-qam', 'newer');

  const starter = (sha?: string) =>
    renderRepoTemplate('game-2d@1', ctx, root, sha).files.find(({ path }) => path === 'src/state.ts')?.content;
  expect(starter(pinned)).toBe('fits the pinned core');
  expect(starter()).toContain('@gm/sdk/motion');
  // A commit this checkout lacks must not fall back to a starter that may not fit.
  expect(() => starter('0'.repeat(40))).toThrow();
});
