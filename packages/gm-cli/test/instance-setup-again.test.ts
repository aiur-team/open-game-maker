import { writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { studio } from './instance-setup.fixture.js';

const REPO = 'maker/play-example-com';
const MARKER = 'Open Game Maker instance play.example.com';
const GM = 'node packages/gm-cli/dist/index.js instance';

const configure = (made: ReturnType<typeof studio>, repository: string) =>
  writeFileSync(made.path('env/api.env'), `OGM_APP_ORIGIN=https://play.example.com\nOGM_INSTANCE_REPO=${repository}\n`);

describe('which instance a run is for', () => {
  it('takes the name of a second run from api.env', async () => {
    const made = studio();
    expect(await made.run('setup', '--name', 'my-games')).toMatchObject({ code: 0, err: [] });
    expect(await made.run('setup')).toEqual({
      code: 0,
      err: [],
      out: ['maker/my-games is already set up; nothing changed'],
    });
    expect(made.creates()).toHaveLength(1);
  });

  it('keeps instances on two ports of one host apart', async () => {
    const made = studio();
    await made.run('setup');
    configure(made, '');
    expect(await made.run('setup', '--app', 'https://play.example.com:8443')).toMatchObject({ code: 0, err: [] });
    expect(made.repos()).toMatchObject({
      [REPO]: { description: MARKER },
      [`${REPO}-8443`]: { description: `${MARKER}:8443` },
    });
  });

  it.each(['http://localhost:5173', 'http://app.localhost', 'http://127.0.0.1:5173', 'http://[::1]:5173'])(
    'asks for a name at %s and says it in the description',
    async (app) => {
      const made = studio();
      const asked = await made.run('setup', '--app', app);
      expect(asked.code).toBe(2);
      expect(asked.err.join()).toContain('is an address of this computer only, as on any other. Try: pass --name');
      expect(made.repos()).toEqual({});
      expect(await made.run('setup', '--app', app, '--name', 'my-games')).toMatchObject({ code: 0, err: [] });
      expect(made.repos()).toMatchObject({
        'maker/my-games': { description: `Open Game Maker instance ${new URL(app).host} my-games` },
      });
      expect((await made.run('setup', '--app', app)).out).toEqual([
        'maker/my-games is already set up; nothing changed',
      ]);
    },
  );

  it.each([true, false])('takes over a repository without a local copy only when told to (main: %s)', async (main) => {
    const made = studio();
    await made.run('setup');
    if (!main) made.git(made.bare(REPO), 'update-ref', '-d', 'refs/heads/main');
    configure(made, '');
    const found = await made.run('setup', '--dir', 'other-computer');
    expect(found.code).toBe(2);
    expect(found.err.join()).toContain(`found ${REPO} on GitHub, made for play.example.com`);
    expect(found.err.join()).toContain(`${GM} setup --dir ${made.path('other-computer')} --use-existing`);
    expect(made.apiEnv()).toContain('OGM_INSTANCE_REPO=\n');
    expect(await made.run('setup', '--dir', 'other-computer', '--use-existing')).toMatchObject({ code: 0, err: [] });
    expect(made.apiEnv()).toContain(`OGM_INSTANCE_REPO=${REPO}\n`);
    expect(made.creates()).toHaveLength(1);
  });
});

describe('a way out of each refusal', () => {
  it('prints commands that run from the checkout', async () => {
    const made = studio({ login: null });
    expect((await made.run('setup', '--name', 'my-games')).out.at(-1)).toBe(`${GM} connect --name my-games`);
    made.signIn({});
    expect((await made.run('connect')).err.join()).toContain(`Try: ${GM} setup`);
    made.env.OGM_ENV_DIR = made.path('none');
    const noFile = await made.run('setup', '--app', 'https://play.example.com');
    expect(noFile.err.join()).toContain('Try: node packages/config/bin/ogm-env-init.mjs api');
  });

  it('says what to do with a configured repository that is empty', async () => {
    const made = studio();
    await made.run('setup');
    made.git(made.bare(REPO), 'update-ref', '-d', 'refs/heads/main');
    made.setRepos({ [REPO]: { full_name: REPO, private: true, description: 'By hand' } });
    const result = await made.run('setup');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain(`OGM_INSTANCE_REPO names ${REPO}, which has no branch main`);
    expect(result.err.join()).toMatch(/Try: push main to it, or empty OGM_INSTANCE_REPO in .*api\.env/u);
  });

  it('names a configured repository that moved', async () => {
    const made = studio();
    configure(made, REPO);
    made.setRepos({ [REPO]: { full_name: 'studio/games', private: true, description: MARKER } });
    const result = await made.run('setup');
    expect(result.err.join()).toContain(`${REPO} is now studio/games on GitHub`);
  });

  it('names both accounts when gh is signed in as another than the configured owner', async () => {
    const made = studio();
    configure(made, 'studio/play-example-com');
    const result = await made.run('setup');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain('studio/play-example-com, but gh is signed in as maker, who cannot see it');
    expect(result.err.join()).toContain('sign in as studio');
    expect(made.creates()).toEqual([]);
  });

  it.each([
    ['GH_TOKEN', { status: 401 }],
    ['GITHUB_TOKEN', { scopes: 'repo' }],
  ])('says that gh uses %s instead of its own sign-in', async (name, state) => {
    const made = studio(state);
    made.env[name] = 'stand-in-value';
    const result = await made.run('setup');
    expect(result.code).toBe(2);
    expect(result.err.join()).toContain(
      `replace ${name} with a token that has the scopes repo and workflow, or unset it`,
    );
    expect(result.err.join()).not.toContain('stand-in-value');
  });

  it('repeats the flags after a stop', async () => {
    const made = studio();
    /* No push leaves this computer: git refuses every protocol. */
    Object.assign(made.env, { GIT_CONFIG_KEY_0: 'protocol.allow', GIT_CONFIG_VALUE_0: 'never' });
    const stopped = await made.run('setup', '--name', 'my-games');
    expect(stopped.code).toBe(1);
    expect(stopped.err.join()).toContain(`is made, but still empty. To upload its files: ${GM} setup --name my-games`);
  });
});
