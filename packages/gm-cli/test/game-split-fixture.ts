import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const SHARED = 'studio/games';
export const CORE = '0123456789ab';
const PATH = '/usr/bin:/bin';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

/**
 * A shared repository with two games. The lantern game was released three times: from its first commit, from a commit
 * that only touched the other game, and from its merged pull request.
 */
export function sharedRepository() {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-split-shared-'));
  let clock = 1_700_000_000;
  const run = (...args: string[]) => {
    const date = `${(clock += 60)} +0200`;
    const env = { PATH, HOME: dir, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env }).trim();
  };
  const commit = (message: string, files: Record<string, string | Buffer>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    run('add', '--all', '--force');
    run('commit', '-qm', message);
    return run('rev-parse', 'HEAD');
  };
  run('init', '-q', '-b', 'main');
  run('config', 'user.name', 'Mona');
  run('config', 'user.email', 'mona@example.invalid');
  run('remote', 'add', 'origin', `https://github.com/${SHARED}.git`);
  const before = commit('Set up the shared repository', {
    'package.json': JSON.stringify({ gameMaker: { instance: true }, packageManager: 'pnpm@10.33.0' }),
    'pnpm-lock.yaml': [
      "lockfileVersion: '9.0'",
      'overrides:',
      "  '@gm/sdk@1': file:vendor/core/x.tgz",
      'importers:',
      '  .: {}',
      '  games/lantern:',
      '    dependencies:',
      '      zod: { specifier: 4.6.7, version: 4.6.7 }',
      '  games/other: {}',
      '',
    ].join('\n'),
    'tsconfig.base.json': JSON.stringify({ compilerOptions: { strict: true, types: ['node'] } }),
    'games/other/package.json': '{}',
  });
  const first = commit('Add the lantern game (#1)', {
    'games/lantern/package.json': JSON.stringify({
      name: '@game/lantern',
      scripts: { build: 'vite build', test: 'vitest run' },
      dependencies: { '@gm/sdk': `file:../../vendor/core/${CORE}/gm-sdk.tgz`, zod: '4.6.7' },
      devDependencies: { '@ogm/gm-cli': `file:../../vendor/core/${CORE}/ogm-gm-cli.tgz` },
    }),
    'games/lantern/tsconfig.json': JSON.stringify({
      extends: '../../tsconfig.base.json',
      compilerOptions: { types: ['vite/client'] },
      include: ['src'],
    }),
    'games/lantern/README.md': 'Lantern\n',
    'games/lantern/src/main.ts': 'export const light = 1;\n',
    'games/lantern/tests/host.test.ts': "import { open } from '../../../scripts/host.mjs';\n",
    'games/lantern/art/hero.png': PNG,
    'games/lantern/docs/decisions.json': '{}',
    'games/lantern/docs/evidence/still.png': PNG,
    'games/lantern/review/1/still.png': PNG,
    'docs/lantern/CONTEXT.md': 'Read me first.\n',
    'docs/lantern/review/round.md': 'Round 1\n',
  });
  const elsewhere = commit('Add rain to the other game (#2)', { 'games/other/rain.ts': 'rain\n' });
  run('checkout', '-qb', 'gate', first);
  commit('Open the gate', { 'games/lantern/src/gate.ts': 'export const gate = 1;\n' });
  run('checkout', '-qb', 'thunder', elsewhere);
  commit('Thunder', { 'games/other/thunder.ts': 'thunder\n' });
  run('checkout', '-q', 'main');
  run('merge', '-q', '--no-ff', 'gate', '-m', 'Merge pull request #3 from studio/gate', '-m', 'feat: Open the gate');
  const merged = run('rev-parse', 'HEAD');
  run('merge', '-q', '--no-ff', 'thunder', '-m', 'Merge pull request #4 from studio/thunder');
  const main = run('rev-parse', 'HEAD');
  run('tag', 'lantern/v1.0.0', first);
  run('tag', '-a', 'lantern/v1.0.1', '-m', 'release', elsewhere);
  run('tag', 'lantern/v1.1.0', merged);
  run('tag', 'other/v1.0.0', elsewhere);
  return { dir, run, commit, before, first, elsewhere, merged, main };
}

/** Sends the shared repository's GitHub address to the fixture, and answers `gh pr list`. */
export function splitEnvironment(shared: string, pulls: object[] = []): NodeJS.ProcessEnv {
  const bin = mkdtempSync(join(tmpdir(), 'ogm-split-bin-'));
  writeFileSync(join(bin, 'pulls.json'), JSON.stringify(pulls));
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncat "${join(bin, 'pulls.json')}"\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return {
    PATH: `${bin}:${PATH}`,
    HOME: bin,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${shared}.insteadOf`,
    GIT_CONFIG_VALUE_0: `https://github.com/${SHARED}.git`,
  };
}
