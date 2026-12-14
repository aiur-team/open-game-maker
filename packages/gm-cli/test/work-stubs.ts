import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { tempDir } from './helpers.js';

/** A git repo with stub `aiur-main` and `gh` that report no features, issues or pulls; returns it and its PATH. */
export function quietWorkRepo(): { root: string; path: string } {
  const root = tempDir('gm-work-quiet-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  execFileSync('git', ['-C', root, 'remote', 'add', 'origin', root]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'aiur-main'), '#!/bin/sh\necho \'{"features":[]}\'\n');
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'aiur-main'), 0o755);
  chmodSync(join(bin, 'gh'), 0o755);
  return { root, path: `${bin}:${process.env.PATH}` };
}

/** A workspace whose job bundle carries a minimal Energy view, so `gm energy` succeeds. */
export function energyWorkspace(): string {
  const cwd = tempDir('gm-energy-quiet-');
  execFileSync('git', ['init', '-q'], { cwd });
  mkdirSync(join(cwd, '.gm', 'context'), { recursive: true });
  writeFileSync(
    join(cwd, '.gm', 'context', 'bundle.json'),
    JSON.stringify({
      v: 1,
      jobId: 'j1',
      gameId: 'g1',
      repo: 'everdred-games/gm-g1',
      kind: 'feature',
      skillPackVersion: '1.0.0',
      skillPackUrl: 'http://127.0.0.1:4000/internal/skills/1.0.0.tgz',
      gameContext: {
        title: 'Castle Run',
        family: 'chunky-low-poly',
        pov: 'iso',
        genre: 'platformer',
        multiplayer: false,
        paidApisDuringGameplay: false,
        branch: 'main',
        lockfilePath: 'assets.lock.json',
      },
      energy: { level: 'limited', preference: 'save', windows: [], services: [], sources: [] },
    }),
  );
  return cwd;
}
