import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';

import { SourceChangeRequestSchema, type CommitResult } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { createCommitApp } from '../../../services/commit/src/server.js';
import { changeFixture } from '../../../services/commit/test/change-fixture.js';
import { fakeApp, filesBelow } from './account.fixture.js';
import { gm, tempDir } from './helpers.js';

const SERVICE = 't'.repeat(32);
const GAMES = { lantern: 'g_lantern', harbour: 'g_harbour' };
type Name = keyof typeof GAMES;

/** An app whose two games lie in real git repositories behind the real commit service, and an agent signed in at it. */
async function studio() {
  const fixture = changeFixture();
  const { origin, state } = await fakeApp();
  const token = `oga1.agt_01KDN0000000000000000000A1.${'s'.repeat(43)}`;
  state.live.add(token);
  state.games = Object.entries(GAMES).map(([slug, id]) => ({ id, slug, title: slug, abilities: ['play', 'edit'] }));
  const { repos, ...operations } = fixture.context;
  const service = createCommitApp({
    ...{ serviceToken: SERVICE, operations, repos, audit: { append: async () => {} } },
    remoteAddress: () => '127.0.0.1',
  });
  const forward = (path: string) => (response: ServerResponse) =>
    void (async () => {
      const answer = await service.request(`/internal${path}`, { headers: { authorization: `Bearer ${SERVICE}` } });
      response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type')! });
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  const submitted: unknown[] = [];
  const accept = (response: ServerResponse, id: string, body: unknown) =>
    void (async () => {
      const change = SourceChangeRequestSchema.parse(body);
      submitted.push(change);
      const result: CommitResult = await fixture.run({ kind: 'submit_change', gameId: id, ...change });
      const send = (status: number, answer: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(answer));
      };
      /* As `services/api/src/game-source/routes.ts` answers. */
      if (result.ok) return send(201, { change: result.change, ticket: result.ticket, commit: result.sha });
      if (result.moved) return send(409, { error: 'main_moved', details: { base: change.base, ...result.moved } });
      return send(422, { error: 'change_refused', details: { reasons: result.verdict.reasons } });
    })();
  for (const id of Object.values(GAMES)) {
    const at = `/api/v1/games/${id}`;
    state.raw[`GET ${at}/source`] = forward(`/games/${id}/source?originals=free`);
    state.raw[`POST ${at}/changes`] = (response) => accept(response, id, state.requests.at(-1)!.body);
    for (let number = 101; number < 110; number += 1)
      state.raw[`GET ${at}/changes/${number}`] = forward(`/games/${id}/changes/${number}`);
  }
  const home = tempDir('gm-source-home-');
  const env = { PATH: process.env.PATH, OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: origin };
  const agent =
    (cwd: string) =>
    async (...argv: string[]) => {
      const result = await gm(argv, { cwd, home, env });
      return { ...result, text: [...result.out, ...result.err].join('\n') };
    };
  /** Opens the game in a new folder, as another agent on another computer would. */
  const open = async (name: Name) => {
    const cwd = tempDir('gm-source-');
    const opened = await agent(cwd)('game', 'open', name);
    expect(opened.err).toEqual([]);
    const root = join(cwd, name, name === 'lantern' ? 'games/lantern' : '.');
    const write = (path: string, text: string) => writeFileSync(join(root, path), text);
    const read = (path: string) => readFileSync(join(root, path), 'utf8');
    return { cwd, root, opened, run: agent(root), outsideOf: agent(cwd), write, read };
  };
  const repository = (name: Name) => (name === 'lantern' ? fixture.shared : fixture.own);
  const inRepository = (name: Name, path: string) => (name === 'lantern' ? `games/lantern/${path}` : path);
  const push = (name: Name, files: Record<string, string>) =>
    repository(name).commit(
      Object.fromEntries(Object.entries(files).map(([path, text]) => [inRepository(name, path), text])),
    );
  const merged = (name: Name) => {
    const { git, pulls } = repository(name);
    const pull = pulls.at(-1)!;
    git(['merge', '-q', '--squash', pull.head.ref]);
    git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'merged']);
    Object.assign(pull, { state: 'closed', merged: true });
  };
  return { ...{ fixture, state, token, env, home, agent, open, repository, inRepository, push, merged, submitted } };
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

describe.each(['harbour', 'lantern'] as const)('a change to %s', (name) => {
  it('goes from the opened source to a pull request and is followed there', async () => {
    const { open, repository, inRepository, env, submitted } = await studio();
    const { root, opened, run, write, read } = await open(name);
    expect(opened.text).toContain(root);
    expect(read('src/main.js')).toBe('one\n');
    expect(filesBelow(join(root, '..')).some(({ text }) => text.includes(env.OGM_AGENT_TOKEN))).toBe(false);
    expect(git(root, 'remote')).toBe('');
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(await run('change', 'submit', '--title', 'Nothing')).toMatchObject({
      code: 2,
      text: expect.stringMatching(/nothing changed/u),
    });

    write('src/main.js', 'two\r\n');
    writeFileSync(join(root, 'src/new.sh'), '#!/bin/sh\n', { mode: 0o755 });
    git(root, 'rm', '-q', 'src/old.js');
    for (const folder of ['node_modules/a', '.claude/skills/gm-core'])
      mkdirSync(join(root, folder), { recursive: true });
    write('node_modules/a/index.js', 'x');
    write('.claude/skills/gm-core/SKILL.md', 'x');
    write('.env', 'KEY=1\n');
    const handed = await run('change', 'submit', '--title', 'Open the gate', '--description', 'Played it.');
    expect(handed.err).toEqual([]);
    expect(handed.out[0]).toBe('handed in change 102 for ticket #101: 3 files');
    const studioSide = repository(name);
    const [pull] = studioSide.pulls;
    const at = (path: string) => studioSide.text(pull!.head.ref, inRepository(name, path));
    expect(at('src/main.js')).toBe('two\r\n');
    expect(() => at('src/old.js')).toThrow();
    expect(studioSide.git(['ls-tree', pull!.head.ref, inRepository(name, 'src/new.sh')])).toMatch(/^100755/u);
    expect(submitted).toHaveLength(1);

    expect(await run('change', 'status')).toMatchObject({
      code: 3,
      text: expect.stringMatching(/102: open[\s\S]*waiting/u),
    });
    studioSide.checks.push(
      { id: 1, name: 'ogm/boundary', status: 'completed', conclusion: 'success' },
      { id: 2, name: 'required', status: 'completed', conclusion: 'failure' },
    );
    expect(await run('change', 'status', '#102')).toMatchObject({
      code: 1,
      text: expect.stringMatching(/failed +required/u),
    });

    /* Handed in again it is the same change, not a second one. */
    write('src/main.js', 'three\n');
    expect((await run('change', 'submit', '--title', 'Open the gate')).out[0]).toMatch(/^replaced change 102/u);
    expect(studioSide.pulls).toHaveLength(1);
    expect(at('src/main.js')).toBe('three\n');
  });

  it('is put on main when that moved meanwhile, and says where both sides changed a file', async () => {
    const { open, push, repository, merged, inRepository } = await studio();
    const { outsideOf, root, run, write, read } = await open(name);
    write('src/main.js', 'mine\n');
    push(name, { 'src/other.js': 'theirs\n' });
    const late = await run('change', 'submit', '--title', 'Mine');
    expect(late).toMatchObject({
      code: 1,
      text: expect.stringMatching(/main moved[\s\S]*src\/other\.js[\s\S]*gm game open/u),
    });
    expect(repository(name).pulls).toEqual([]);

    const moved = await run('game', 'open');
    expect(moved).toMatchObject({ code: 0, text: expect.stringMatching(/main moved/u) });
    expect([read('src/main.js'), read('src/other.js')]).toEqual(['mine\n', 'theirs\n']);
    expect((await run('change', 'submit', '--title', 'Mine')).code).toBe(0);
    expect(repository(name).text(repository(name).pulls[0]!.head.ref, inRepository(name, 'src/other.js'))).toBe(
      'theirs\n',
    );

    push(name, { 'src/main.js': 'theirs too\n' });
    expect(await run('change', 'status')).toMatchObject({
      code: 1,
      text: expect.stringMatching(/main moved[\s\S]*src\/main\.js/u),
    });
    /* From the folder it was opened in, by its name, it is the same way. */
    const outside = await outsideOf('game', 'open', name);
    expect(outside).toMatchObject({ code: 1, text: expect.stringMatching(/both sides.*src\/main\.js/u) });
    expect(read('src/main.js')).toMatch(/<<<<<<<[\s\S]*mine[\s\S]*theirs too/u);
    for (const again of [
      ['change', 'submit', '--title', 'Mine'],
      ['game', 'open'],
    ])
      expect(await run(...again)).toMatchObject({
        code: 2,
        text: expect.stringMatching(/both sides changed src\/main\.js/u),
      });
    write('src/main.js', 'both\n');
    git(root, 'add', 'src/main.js');
    expect((await run('change', 'submit', '--title', 'Mine')).out[0]).toMatch(/^replaced change 102.* 1 file$/u);

    merged(name);
    expect(await run('change', 'status')).toMatchObject({ code: 0, text: expect.stringMatching(/merged/u) });
    expect((await run('game', 'open')).code).toBe(0);
    expect((await run('change', 'submit', '--title', 'Mine')).text).toMatch(/nothing changed/u);
    write('src/main.js', 'next\n');
    expect((await run('change', 'submit', '--title', 'Next')).out[0]).toMatch(/^handed in change 104/u);
  });
});

describe('what does not go in', () => {
  it('leaves nothing behind for a user who may only play', async () => {
    const { state, agent } = await studio();
    state.raw['GET /api/v1/games/g_harbour/source'] = (response) => {
      response.writeHead(403, { 'content-type': 'application/json' });
      response.end('{"error":"forbidden"}');
    };
    const cwd = tempDir('gm-source-');
    expect(await agent(cwd)('game', 'open', 'harbour')).toMatchObject({
      code: 1,
      text: expect.stringMatching(/right to edit/u),
    });
    expect((await agent(cwd)('game', 'open', 'secret')).text).toMatch(/no game secret.*gm whoami/u);
    expect(filesBelow(cwd)).toEqual([]);
  });

  it('says why the checks refused a change, and takes it once that is put right', async () => {
    const { open, repository } = await studio();
    const { root, run, write } = await open('harbour');
    write('src/main.js', `const key = 'ghp_${'a1B2'.repeat(9)}';\n`);
    const refused = await run('change', 'submit', '--title', 'Key');
    expect(refused).toMatchObject({
      code: 1,
      text: expect.stringMatching(/checks refused it:\n {2}src\/main\.js: \S/u),
    });
    expect(repository('harbour').pulls).toEqual([]);
    write('src/main.js', 'two\n');
    symlinkSync('main.js', join(root, 'src/link.js'));
    expect((await run('change', 'submit', '--title', 'Key')).text).toMatch(/src\/link\.js is a symbolic link/u);
    git(root, 'config', 'core.excludesFile', join(root, '.git/info/mine'));
    writeFileSync(join(root, '.git/info/mine'), 'link.js\n');
    expect((await run('change', 'submit', '--title', 'Key')).code).toBe(0);
  });

  it('keeps the work when the sign-in ended, and goes on after the next one', async () => {
    const { open, state, token, home, agent } = await studio();
    const { root, run, write, read } = await open('harbour');
    write('src/main.js', 'two\n');
    state.live.delete(token);
    for (const command of [
      ['change', 'submit', '--title', 'Two'],
      ['change', 'status', '7'],
      ['game', 'open'],
    ])
      expect(await run(...command)).toMatchObject({
        code: 2,
        text: expect.stringMatching(/ended or expired.*gm login/u),
      });
    expect(read('src/main.js')).toBe('two\n');
    state.live.add(token);
    expect((await run('change', 'submit', '--title', 'Two')).code).toBe(0);
    const elsewhere = await gm(['change', 'status'], {
      ...{ cwd: root, home },
      env: { PATH: process.env.PATH, OGM_AGENT_TOKEN: token, OGM_APP_ORIGIN: 'https://other.example' },
    });
    expect(elsewhere.err.join()).toMatch(/this source is from http.*other\.example/u);
    expect((await agent(home)('change', 'status')).text).toMatch(/no game that gm opened/u);
  });

  it('never takes back what is new on main after a merge that was given up', async () => {
    const { open, push, repository } = await studio();
    const { root, run, write } = await open('harbour');
    write('src/main.js', 'mine\n');
    push('harbour', { 'src/main.js': 'theirs\n', 'src/other.js': 'theirs\n' });
    expect((await run('game', 'open')).code).toBe(1);
    git(root, 'merge', '--abort');
    expect((await run('change', 'submit', '--title', 'Mine')).text).toMatch(/not on the source.*gm game open/u);
    expect(repository('harbour').pulls).toEqual([]);
    expect((await run('game', 'open')).text).toMatch(/both sides/u);
  });

  it('names originals that stay at the studio, and their absence is no change', async () => {
    const { open, push } = await studio();
    push('harbour', { 'assets/hero.png': 'art without a licence entry' });
    const { root, opened, run, write } = await open('harbour');
    expect(opened.text).toMatch(/stay at the studio.*assets\/hero\.png/u);
    expect(existsSync(join(root, 'assets'))).toBe(false);
    write('src/main.js', 'two\n');
    expect((await run('change', 'submit', '--title', 'Two')).out[0]).toMatch(/1 file$/u);
  });

  it('does not write over a folder that holds something else', async () => {
    const { agent } = await studio();
    const cwd = tempDir('gm-source-');
    mkdirSync(join(cwd, 'harbour'));
    writeFileSync(join(cwd, 'harbour/notes.txt'), 'mine\n');
    expect(await agent(cwd)('game', 'open', 'harbour')).toMatchObject({
      code: 2,
      text: expect.stringMatching(/not empty.*--dir/u),
    });
    expect((await agent(cwd)('game', 'open', 'harbour', '--dir', 'other')).code).toBe(0);
    expect(readFileSync(join(cwd, 'other/src/main.js'), 'utf8')).toBe('one\n');
  });
});
