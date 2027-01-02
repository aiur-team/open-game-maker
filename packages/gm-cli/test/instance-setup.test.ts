import { chmodSync, existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderInstanceTemplate } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { studio, type Studio } from './instance-setup.fixture.js';

const REPO = 'maker/play-example-com';
const MARKER = 'Open Game Maker instance play.example.com';

/** Nothing on GitHub, and api.env as it was. */
function expectUntouched(made: Studio) {
  expect(made.repos()).toEqual({});
  expect(made.apiEnv()).toContain('OGM_INSTANCE_REPO=\n');
}

/** GitHub takes the repository but not the files, as after a stop between the two. */
async function stopBeforeUpload(made: Studio, message = 'fatal: the connection was lost') {
  const hook = join(made.path('bin'), 'git');
  writeFileSync(
    hook,
    `#!/bin/sh\ncase " $* " in *" push "*) echo "${message}" >&2; exit 1;; esac\nexec /usr/bin/git "$@"\n`,
  );
  chmodSync(hook, 0o755);
  const stopped = await made.run('setup');
  writeFileSync(hook, '#!/bin/sh\nexec /usr/bin/git "$@"\n');
  return stopped;
}

describe('gm instance setup', () => {
  it('makes the private repository from the template, uploads main and records the name', async () => {
    const made = studio();
    const result = await made.run('setup');
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(made.repos()).toEqual({ [REPO]: { full_name: REPO, private: true, description: MARKER } });
    const files = renderInstanceTemplate().files.map(({ path }) => path);
    expect(made.git(made.bare(REPO), 'ls-tree', '-r', '--name-only', 'main').split('\n').sort()).toEqual(files.sort());
    expect(made.git(made.local, 'remote', 'get-url', '--push', 'origin')).toContain(REPO);
    expect(made.apiEnv()).toBe(
      `OGM_APP_ORIGIN=https://play.example.com\nOGM_API_PORT=4300\nOGM_INSTANCE_REPO=${REPO}\n`,
    );
    expect(statSync(made.path('env/api.env')).mode & 0o777).toBe(0o600);
  });

  it('changes nothing on a second run, without the local copy too', async () => {
    const made = studio();
    await made.run('setup');
    const [main, env] = [made.git(made.bare(REPO), 'rev-parse', 'main'), made.apiEnv()];
    const unchanged = { code: 0, err: [], out: [`${REPO} is already set up; nothing changed`] };
    expect(await made.run('setup')).toEqual(unchanged);
    expect(await made.run('setup', '--dir', 'elsewhere')).toEqual(unchanged);
    expect(existsSync(made.path('elsewhere'))).toBe(false);
    expect(made.git(made.bare(REPO), 'rev-parse', 'main')).toBe(main);
    expect(made.apiEnv()).toBe(env);
    expect(made.creates()).toHaveLength(1);
  });

  it('goes on with the same repository after a stop before the upload', async () => {
    const made = studio();
    const stopped = await stopBeforeUpload(made);
    expect(stopped.code).toBe(1);
    expect(stopped.err.join()).toContain(`${REPO} is made, but still empty. To upload its files: node`);
    expect(made.apiEnv()).toContain('OGM_INSTANCE_REPO=\n');
    expect(await made.run('setup')).toMatchObject({ code: 0, err: [] });
    expect(made.git(made.bare(REPO), 'log', '--format=%s', 'main')).toBe(MARKER);
    expect(made.apiEnv()).toContain(`OGM_INSTANCE_REPO=${REPO}\n`);
    expect(made.creates()).toHaveLength(1);
  });

  it('records the name after a stop between the upload and api.env', async () => {
    const made = studio();
    await made.run('setup');
    writeFileSync(made.path('env/api.env'), 'OGM_APP_ORIGIN=https://play.example.com\n');
    const result = await made.run('setup');
    expect(result).toMatchObject({ code: 0, out: [expect.stringContaining(`wrote OGM_INSTANCE_REPO=${REPO}`)] });
    expect(made.creates()).toHaveLength(1);
  });

  it('makes it in an organization, and finds it there again without the flag', async () => {
    const made = studio();
    expect(await made.run('setup', '--org', 'studio')).toMatchObject({ code: 0, err: [] });
    expect(made.creates()).toEqual(['POST orgs/studio/repos']);
    expect((await made.run('setup')).out).toEqual(['studio/play-example-com is already set up; nothing changed']);
  });

  it('refuses when api.env names another repository', async () => {
    const made = studio();
    writeFileSync(made.path('env/api.env'), 'OGM_INSTANCE_REPO=maker/old-games\n');
    const result = await made.run('setup', '--app', 'https://play.example.com', '--name', 'new-games');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain('OGM_INSTANCE_REPO already names maker/old-games, not new-games');
    expect(made.repos()).toEqual({});
    expect(made.apiEnv()).toBe('OGM_INSTANCE_REPO=maker/old-games\n');
  });
});

describe('gm instance setup without a permission', () => {
  it.each([
    ['workflow', { scopes: 'repo, gist' }, [], 'lacks the permission workflow. Try: gh auth refresh'],
    ['repo', { scopes: 'workflow' }, [], 'lacks the permission repo. Try: gh auth refresh'],
    ['a valid sign-in', { status: 401 }, [], 'no longer accepts the sign-in of gh. Try: gh auth login'],
    ['the right to create', { refuse: 403, scopes: '' }, [], 'may not create repositories (GitHub answered 403'],
    ['the organization', { refuse: 403 }, ['--org', 'studio'], 'create repositories in the organization studio'],
    ['a free name', { hidden: REPO }, [], `the name ${REPO} is taken by a repository that maker cannot see`],
  ])('names what is missing and makes nothing: %s', async (_name, state, flags, message) => {
    const made = studio(state);
    const result = await made.run('setup', ...flags);
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain(message);
    expectUntouched(made);
    expect(existsSync(made.local)).toBe(false);
  });

  it('names the permission GitHub asks for only at the upload', async () => {
    const made = studio({ scopes: '' });
    const result = await stopBeforeUpload(made, 'refusing to update workflow ci.yml without workflow scope');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain('still empty: the GitHub sign-in of gh lacks the permission workflow');
  });

  it('leaves a repository alone that something else made under the name', async () => {
    const made = studio();
    const theirs = { [REPO]: { full_name: REPO, private: true, description: 'My site' } };
    made.setRepos(theirs);
    const result = await made.run('setup');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain(
      `the name ${REPO} is taken by a repository that was not made for this instance`,
    );
    expect(made.repos()).toEqual(theirs);
    expect(made.apiEnv()).toContain('OGM_INSTANCE_REPO=\n');
    expect(await made.run('setup', '--name', 'studio-games')).toMatchObject({ code: 0, err: [] });
  });

  it('refuses a public repository', async () => {
    const made = studio();
    await made.run('setup');
    made.setRepos({ [REPO]: { full_name: REPO, private: false, description: MARKER } });
    expect((await made.run('setup')).err.join()).toContain(`${REPO} is public`);
  });

  it('prints a command to run next that works from anywhere, whatever the folder is called', async () => {
    const made = studio({ login: null });
    const { out } = await made.run('setup', '--dir', "kit's games");
    expect(out.at(-1)).toContain(` connect --dir '${made.path("kit'\\''s games")}'`);
  });

  it('takes no existing repository for a folder that holds something else', async () => {
    const made = studio();
    await made.run('setup');
    writeFileSync(made.path('env/api.env'), 'OGM_APP_ORIGIN=https://play.example.com\nOGM_INSTANCE_REPO=\n');
    mkdirSync(made.path('other'));
    writeFileSync(made.path('other/keep.txt'), 'keep\n');
    const result = await made.run('setup', '--use-existing', '--dir', 'other');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain("holds something else than this instance's repository");
    expect(made.apiEnv()).toContain('OGM_INSTANCE_REPO=\n');
  });

  it('asks for a folder and an api.env before it makes anything', async () => {
    const made = studio();
    mkdirSync(made.local, { recursive: true });
    writeFileSync(join(made.local, 'keep.txt'), 'keep\n');
    expect((await made.run('setup')).err.join()).toContain("holds something else than this instance's repository");
    made.env.OGM_ENV_DIR = made.path('none');
    const result = await made.run('setup', '--app', 'https://play.example.com', '--dir', 'copy');
    expect(result.err.join()).toContain('ogm-env-init.mjs api');
    expectUntouched(made);
  });
});

describe('gm instance connect', () => {
  it('uploads what setup made without an account, with the work done since', async () => {
    const made = studio({ login: null });
    const first = await made.run('setup');
    expect(first).toMatchObject({ code: 0, err: [] });
    expect(first.out.join('\n')).toContain('gh is not signed in to GitHub. To upload it: gh auth login, then');
    expect((await made.run('setup')).out[0]).toBe(`already made in ${made.local}; nothing changed`);
    expect((await made.run('connect')).err.join()).toContain('gh is not signed in to GitHub. Try: gh auth login');
    expectUntouched(made);

    made.git(
      made.local,
      '-c',
      'user.name=m',
      '-c',
      'user.email=m@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'A game',
    );
    made.signIn({});
    expect(await made.run('connect')).toMatchObject({ code: 0, err: [] });
    expect(made.git(made.bare(REPO), 'log', '--format=%s', 'main')).toBe(`A game\n${MARKER}`);
    expect(made.apiEnv()).toContain(`OGM_INSTANCE_REPO=${REPO}\n`);
    expect((await made.run('connect')).out).toEqual([`${REPO} is already set up; nothing changed`]);
  });

  it('goes on without gh installed', async () => {
    const made = studio();
    mkdirSync(made.path('only-git'));
    symlinkSync('/usr/bin/git', made.path('only-git/git'));
    made.env.PATH = made.path('only-git');
    const result = await made.run('setup');
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(result.out.join()).toContain('on this computer only: gh is not installed');
    expect(made.git(made.local, 'log', '--format=%s')).toBe(MARKER);
  });

  it('has nothing to upload before setup', async () => {
    const made = studio();
    const result = await made.run('connect');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain('nothing to upload in');
    expectUntouched(made);
  });

  it('does not call a local copy uploaded when GitHub has other content', async () => {
    const made = studio();
    await made.run('setup');
    made.signIn({ login: null });
    writeFileSync(made.path('env/api.env'), 'OGM_APP_ORIGIN=https://play.example.com\n');
    await made.run('setup', '--dir', 'second');
    made.git(
      made.path('second'),
      '-c',
      'user.name=m',
      '-c',
      'user.email=m@example.com',
      'commit',
      '-q',
      '--amend',
      '--allow-empty',
      '--no-edit',
      '--date=2020-01-01T00:00:00Z',
    );
    made.signIn({});
    const result = await made.run('connect', '--dir', 'second');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain(`${REPO} already has other content than`);
  });
});
