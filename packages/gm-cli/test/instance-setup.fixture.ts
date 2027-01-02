import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { gm, tempDir } from './helpers.js';

/*
 * A stand-in for `gh api`. `github/<owner>/<name>.git` are bare repositories, `repos.json` what GitHub knows of them,
 * and `state.json` who is signed in and what is refused. Every request is a line of `calls.log`.
 */
const GH = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { execFileSync, spawnSync } = require('node:child_process');
const root = ROOT;
const json = (name) => JSON.parse(readFileSync(root + '/' + name, 'utf8'));
const state = json('state.json');
const repos = json('repos.json');
const args = process.argv.slice(2);
if (args[0] !== 'api') process.exit(9);
const method = args[args.indexOf('--method') + 1];
const path = args[args.indexOf('--method') + 2];
const field = (name) => args.find((arg) => arg.startsWith(name + '='))?.slice(name.length + 1);
appendFileSync(root + '/calls.log', method + ' ' + path + '\\n');
if (!state.login) {
  console.error('To get started with GitHub CLI, please run:  gh auth login');
  process.exit(4);
}
const answer = (status, body) => {
  process.stdout.write('HTTP/2.0 ' + status + ' X\\r\\nX-Oauth-Scopes: ' + state.scopes + '\\r\\n\\r\\n' + JSON.stringify(body));
  process.exit(status < 300 ? 0 : 1);
};
const [kind, owner, name, what, id] = path.split('/');
const git = (...command) => spawnSync('git', ['-C', root + '/github/' + owner + '/' + name + '.git', ...command]).status === 0;
if (path === 'user') answer(state.status ?? 200, { login: state.login });
if (method === 'POST') {
  const account = kind === 'orgs' ? owner : state.login;
  const full = account + '/' + field('name');
  if (state.refuse) answer(state.refuse, { message: 'Refused by GitHub' });
  if (repos[full] || state.hidden === full)
    answer(422, { message: 'Repository creation failed.', errors: [{ message: 'name already exists on this account' }] });
  repos[full] = { full_name: full, private: field('private') === 'true', description: field('description') };
  execFileSync('git', ['init', '--quiet', '--bare', root + '/github/' + full + '.git']);
  writeFileSync(root + '/repos.json', JSON.stringify(repos));
  answer(201, repos[full]);
}
const repo = repos[owner + '/' + name];
if (!repo) answer(404, { message: 'Not Found' });
if (!what) answer(200, repo);
const found = what === 'branches' ? git('rev-parse', '--verify', 'refs/heads/' + id) : git('cat-file', '-e', id + '^{commit}');
answer(found ? 200 : 404, {});
`;

export type Studio = ReturnType<typeof studio>;

/** A machine with an api.env, a stand-in `gh`, and GitHub's addresses sent to local bare repositories. */
export function studio(state: object = {}) {
  const root = tempDir('gm-instance-setup-');
  const path = (name: string) => join(root, name);
  for (const dir of ['bin', 'env', 'github', 'home']) mkdirSync(path(dir));
  writeFileSync(path('bin/gh'), GH.replace('ROOT', JSON.stringify(root)));
  chmodSync(path('bin/gh'), 0o755);
  writeFileSync(path('repos.json'), '{}');
  writeFileSync(path('calls.log'), '');
  writeFileSync(
    path('env/api.env'),
    'OGM_APP_ORIGIN=https://play.example.com\nOGM_INSTANCE_REPO=\nOGM_API_PORT=4300\n',
  );
  const signIn = (change: object) =>
    writeFileSync(path('state.json'), JSON.stringify({ login: 'maker', scopes: 'repo, workflow', ...change }));
  signIn(state);
  const env: Record<string, string> = {
    // eslint-disable-next-line no-restricted-properties -- the stand-in sits in front of the real PATH (git, node)
    PATH: `${path('bin')}:${process.env.PATH ?? ''}`,
    HOME: path('home'),
    OGM_ENV_DIR: path('env'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${path('github')}/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/',
  };
  const git = (repository: string, ...args: string[]) =>
    execFileSync('git', ['-C', repository, ...args], { env, encoding: 'utf8' }).trim();
  return {
    path,
    env,
    signIn,
    git,
    run: (command: string, ...flags: string[]) =>
      gm(['instance', command, ...flags], { cwd: root, home: path('home'), env }),
    bare: (repository: string) => path(`github/${repository}.git`),
    onGitHub: (repository: string) => existsSync(path(`github/${repository}.git`)),
    repos: () => JSON.parse(readFileSync(path('repos.json'), 'utf8')) as Record<string, object>,
    setRepos: (repos: object) => writeFileSync(path('repos.json'), JSON.stringify(repos)),
    creates: () => readFileSync(path('calls.log'), 'utf8').match(/^POST .*$/gmu) ?? [],
    apiEnv: () => readFileSync(path('env/api.env'), 'utf8'),
    local: path('home/games/play-example-com'),
  };
}
