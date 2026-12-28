import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { env as hostEnv } from 'node:process';

import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';
import { vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

export const EXAMPLE = '@gm/pack-example';
export const OTHER = '@gm/pack-other';

export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
export const pack = (name: string, extra: object = {}) => ({
  name,
  ...{ version: '0.0.0', private: true, type: 'module', exports: './dist/index.js' },
  scripts: { build: 'node build.mjs' },
  ...extra,
});
const BUILD = "import { cpSync } from 'node:fs';\ncpSync('src', 'dist', { recursive: true });\n";

/** GitHub as local folders, a `gh` that keeps its calls, and a host home. Git, pnpm and tar are the real ones. */
export function host() {
  const root = tempDir('games-instance-pin-');
  const home = join(root, 'home');
  const bin = join(root, 'bin');
  const calls = join(root, 'gh.log');
  const pulls = join(root, 'pulls.json');
  const closed = join(root, 'closed.json');
  const config = join(root, 'gitconfig');
  for (const folder of [home, bin]) mkdirSync(folder);
  writeFileSync(calls, '');
  for (const list of [pulls, closed]) writeFileSync(list, '[]');
  writeFileSync(
    config,
    `[url "file://${root}/github/"]\n\tinsteadOf = https://github.com/\n[user]\n\tname = t\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = main\n`,
  );
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\ncase "$*" in\n*'--state closed'*) cat '${closed}' ;;\n'pr list'*) cat '${pulls}' ;;\n*) echo https://github.com/studio/pull/1 ;;\nesac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  /* What the pnpm that locks a game is started with; the build of the shared repository uses the one on the host. */
  const started = join(root, 'pnpm.log');
  const real = execFileSync('sh', ['-c', 'command -v pnpm'], { encoding: 'utf8' }).trim();
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/bin/sh\n{ env; find . -name '.*' -type f; cat package.json; } >> '${started}'\n` +
      `[ ! -e '${root}/fail' ] || { rm '${root}/fail'; echo stopped; exit 1; }\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  const env = { PATH: `${bin}${delimiter}${hostEnv.PATH}`, GIT_CONFIG_GLOBAL: config };
  const repository = (name: string, files: Record<string, string>) => {
    const work = join(root, 'work', name);
    const bare = join(root, 'github', `${name}.git`);
    mkdirSync(work, { recursive: true });
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    git(bare, 'config', 'uploadpack.allowFilter', 'true');
    git(work, 'init', '-q', '-b', 'main');
    const push = (changes: Record<string, string>) => {
      for (const [path, content] of Object.entries(changes)) {
        mkdirSync(dirname(join(work, path)), { recursive: true });
        writeFileSync(join(work, path), content);
      }
      git(work, 'add', '-A');
      git(work, 'commit', '-qm', 'fixture');
      git(work, 'push', '-q', bare, 'HEAD:main');
      return git(work, 'rev-parse', 'HEAD');
    };
    return { work, bare, push, first: push(files) };
  };
  const instance = repository('studio/shared', {
    'package.json': json({ name: 'shared', private: true }),
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    'pnpm-lock.yaml':
      "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n\n  packages/pack-example: {}\n\n  packages/pack-other: {}\n",
    'packages/pack-example/package.json': json(pack(EXAMPLE)),
    'packages/pack-example/build.mjs': BUILD,
    'packages/pack-example/src/index.js': 'export const cell = 32;\n',
    'packages/pack-other/package.json': json(pack(OTHER)),
    'packages/pack-other/build.mjs': BUILD,
    'packages/pack-other/src/index.js': 'export const cell = 16;\n',
  });
  const run = (command: string, ...args: string[]) =>
    gm(['games', command, '--instance', 'studio/shared', ...args], { home, env, cwd: root });
  const ghCalls = () => readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  return {
    root,
    home,
    env,
    instance,
    repository,
    run,
    pulls,
    closed,
    started,
    ghCalls,
    records: pinDirectory(INSTANCE_PIN, home),
  };
}

export const manifest = (name: string) => json({ name: `@game/${name}`, private: true, type: 'module' });
export const lock = (...importers: string[]) =>
  `lockfileVersion: '9.0'\n\nimporters:\n${importers.map((name) => `\n  ${name}: {}\n`).join('')}`;
