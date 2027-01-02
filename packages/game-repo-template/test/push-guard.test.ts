import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { renderDaemonFiles } from '../src/index.js';

vi.setConfig({ testTimeout: 30_000 });
// aiur daemons run hooks with plain git; drop an agent workspace's git guard from PATH.
const HOOK_PATH = (process.env.PATH ?? '')
  .split(':')
  .filter((dir) => !dir.includes('/.aiur-runtime/'))
  .join(':');
const URL = 'git@github.com:example/lantern.git';

/** An agent's workspace of example/lantern, whose visibility on GitHub is what `says` was last given. */
function workspace(visibility: string) {
  const root = mkdtempSync(join(tmpdir(), 'ogm-push-guard-'));
  const [bin, dir, remote] = ['bin', 'workspace', 'example/lantern.git'].map((name) => join(root, name)) as [
    ...[string, string, string],
  ];
  for (const path of [bin, dir, remote]) mkdirSync(path, { recursive: true });
  const program = (path: string, text: string) => {
    writeFileSync(path, `#!/bin/sh\n${text}\n`);
    chmodSync(path, 0o755);
  };
  program(
    join(bin, 'gh'),
    `[ "$*" = 'api repos/example/lantern --jq .visibility' ] && [ -s '${root}/answer' ] && cat '${root}/answer'`,
  );
  program(join(bin, 'ssh'), `cd '${root}' && for last; do :; done && eval "$last"`);
  const env = {
    ...{ PATH: `${bin}:${HOOK_PATH}`, HOME: root, GIT_SSH_COMMAND: join(bin, 'ssh'), GIT_SSH_VARIANT: 'simple' },
    ...{ THIS_REPOSITORY_URL: URL, THIS_BASE_BRANCH: 'main', AIUR_HOOK_TICKET_IDENTIFIER: '12' },
    ...{ OGM_HOOK_SECRET_FILE: join(root, 'none') },
    ...{ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: 'pipe' });
  const says = (answer: string) => writeFileSync(join(root, 'answer'), answer);
  const hooks = parse(renderDaemonFiles().hooks) as { after_create: string; before_run: string };
  const run = (hook: string) => execFileSync('bash', ['-c', hook], { cwd: dir, env, stdio: 'pipe' });

  const seed = ['-C', remote];
  git(...seed, 'init', '-q', '--bare', '-b', 'main');
  const tree = git(...seed, 'hash-object', '-t', 'tree', '-w', '/dev/null').trim();
  git(...seed, 'update-ref', 'refs/heads/main', git(...seed, 'commit-tree', '-m', 'start', tree).trim());
  says(visibility);
  run(hooks.after_create);
  run(hooks.before_run);
  return {
    ...{ root, dir, git, says, program },
    nextTurn: () => run(hooks.before_run),
    push() {
      git('commit', '-q', '--allow-empty', '-m', 'work');
      const { status, stderr } = spawnSync('git', ['push', '-q', 'origin', 'HEAD'], {
        cwd: dir,
        env,
        encoding: 'utf8',
      });
      const pushed = git(...seed, 'for-each-ref', '--format=%(objectname)', 'refs/heads/aiur/12').trim();
      return { refused: status !== 0, stderr, arrived: pushed === git('rev-parse', 'HEAD').trim() };
    },
  };
}

it('refuses an agent’s next push once its repository was made public', () => {
  const { push, says, nextTurn } = workspace('private');
  expect(push()).toMatchObject({ refused: false, arrived: true });
  says('public');
  const refused = {
    ...{ refused: true, arrived: false },
    stderr: expect.stringContaining('Push refused: everyone can read example/lantern on GitHub now'),
  };
  expect(push()).toMatchObject(refused);
  nextTurn();
  expect(push()).toMatchObject(refused);
});

it.each([
  ['no answer', ''],
  ['an unclear one', 'null'],
])('refuses a push on %s, and lets it through when GitHub says private again', (_label, answer) => {
  const { push, says } = workspace('private');
  says(answer);
  expect(push()).toMatchObject({
    ...{ refused: true, arrived: false },
    stderr: expect.stringContaining('Push refused: GitHub did not say that example/lantern is private'),
  });
  says('private');
  expect(push()).toMatchObject({ refused: false, arrived: true });
});

it('lets agents push to a repository that was public when they began', () => {
  const { push, says } = workspace('public');
  expect(push()).toMatchObject({ refused: false, arrived: true });
  says('');
  expect(push()).toMatchObject({ refused: false, arrived: true });
});

it('stays when a tool of the game installs its own hooks, which still run', () => {
  const { root, dir, git, push, says, program } = workspace('private');
  mkdirSync(join(dir, '.husky'));
  for (const name of ['pre-commit', 'pre-push'])
    program(join(dir, '.husky', name), `echo "$1" >> '${root}/${name}.log'`);
  git('config', 'core.hooksPath', '.husky');
  expect(push()).toMatchObject({ refused: false, arrived: true });
  expect(readFileSync(join(root, 'pre-push.log'), 'utf8')).toBe('origin\n');
  expect(existsSync(join(root, 'pre-commit.log'))).toBe(true);
  says('public');
  expect(push()).toMatchObject({ refused: true, arrived: false });
});

it.each(['https://github.com/example/lantern', 'https://bot:token@github.com/example/lantern.git'])(
  'knows the repository of %s',
  (url) => {
    const { dir, root } = workspace('private');
    const env = { PATH: `${join(root, 'bin')}:${HOOK_PATH}`, HOME: root };
    const hook = join(dir, '.git/ogm-hooks/pre-push');
    expect(spawnSync(hook, ['origin', url], { cwd: dir, env }).status).toBe(0);
  },
);
