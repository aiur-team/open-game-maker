import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { openGame } from '../src/game-source/open.js';
import { commitSource } from '../src/game-source/source.js';
import { filesBelow } from './account.fixture.js';
import { studio } from './game-source.fixture.js';
import { gm, tempDir } from './helpers.js';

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
    expect(handed.out[0]).toBe('handed in change 101 for ticket #101: 3 files');
    const studioSide = repository(name);
    const [pull] = studioSide.pulls;
    const at = (path: string) => studioSide.text(pull!.head.ref, inRepository(name, path));
    expect(at('src/main.js')).toBe('two\r\n');
    expect(() => at('src/old.js')).toThrow();
    expect(studioSide.git(['ls-tree', pull!.head.ref, inRepository(name, 'src/new.sh')])).toMatch(/^100755/u);
    expect(submitted).toHaveLength(1);

    expect(await run('change', 'status')).toMatchObject({
      code: 3,
      text: expect.stringMatching(/101: open[\s\S]*waiting/u),
    });
    studioSide.checks.push(
      { id: 1, name: 'ogm/boundary', status: 'completed', conclusion: 'success' },
      { id: 2, name: 'required', status: 'completed', conclusion: 'failure' },
    );
    expect(await run('change', 'status', '#101')).toMatchObject({
      code: 1,
      text: expect.stringMatching(/failed +required/u),
    });

    /* Handed in again it is the same change, not a second one. */
    write('src/main.js', 'three\n');
    expect((await run('change', 'submit', '--title', 'Open the gate')).out[0]).toMatch(/^replaced change 101/u);
    expect(studioSide.pulls).toHaveLength(1);
    expect(at('src/main.js')).toBe('three\n');
  });
});

describe.each(['harbour', 'lantern'] as const)('a change to %s', (name) => {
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
    expect(await run('change', 'submit', '--title', 'Mine')).toMatchObject({ code: 0, err: [] });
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
    expect((await run('change', 'submit', '--title', 'Mine')).out[0]).toMatch(/^replaced change 101.* 1 file$/u);

    merged(name);
    expect(await run('change', 'status')).toMatchObject({ code: 0, text: expect.stringMatching(/merged/u) });
    expect(await run('game', 'open')).toMatchObject({ code: 0, err: [] });
    expect((await run('change', 'submit', '--title', 'Mine')).text).toMatch(/nothing changed/u);
    write('src/main.js', 'next\n');
    expect((await run('change', 'submit', '--title', 'Next')).out[0]).toMatch(/^handed in change 102/u);
  });
});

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
  expect(await run('change', 'submit', '--title', 'Key')).toMatchObject({ code: 0, err: [] });
});

it('puts work on somebody else’s game into the maker’s own copy', async () => {
  const { open, state } = await studio();
  const { root, run, write } = await open('harbour');
  /* Stands for the copy, in which the same file went on. */
  const own = await open('harbour');
  own.write('src/main.js', 'zero\none\n');
  git(own.root, 'config', 'diff.noprefix', 'true');
  write('src/main.js', 'two\n');
  writeFileSync(join(root, 'src/new.bin'), Buffer.from([0, 255, 10]), { mode: 0o755 });
  git(own.root, ...['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qam', 'mine']);
  const copy = { id: 'g_copy', slug: 'harbour-fork', title: 'Harbour (fork)' };
  state.raw['POST /api/v1/games/g_harbour/changes'] = (response) => {
    response.writeHead(409, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'own_copy_first', details: { copy } }));
  };
  const before = git(root, 'status', '--porcelain');
  const refused = await run('change', 'submit', '--title', 'Jump');
  expect(refused).toMatchObject({ code: 1, text: expect.stringMatching(/gm game open 'harbour-fork' --dir '/u) });
  const commands = refused.err.filter((line) => line.startsWith('  git ')).join('\n');
  expect(() => execFileSync('sh', ['-c', commands], { cwd: own.root, stdio: 'pipe' })).toThrow();
  /* Both changed the line, so git marks it, and the rest is there. */
  expect(own.read('src/main.js')).toMatch(/<<<<<<<[\s\S]*one[\s\S]*two/u);
  expect(readFileSync(join(own.root, 'src/new.bin'))).toEqual(Buffer.from([0, 255, 10]));
  expect(statSync(join(own.root, 'src/new.bin')).mode & 0o111).not.toBe(0);
  expect(git(root, 'status', '--porcelain')).toBe(before);
});

it('prints commands that work from a folder with spaces', async () => {
  const { agent, state } = await studio();
  const cwd = join(tempDir('gm-source-'), 'My Games’ "old"');
  mkdirSync(cwd);
  await agent(cwd)('game', 'open', 'harbour');
  const root = join(cwd, 'harbour');
  writeFileSync(join(root, 'src/main.js'), 'two\n');
  state.raw['POST /api/v1/games/g_harbour/changes'] = (response) => {
    response.writeHead(409, { 'content-type': 'application/json' });
    const copy = { id: 'g_harbour', slug: 'harbour', title: 'Harbour' };
    response.end(JSON.stringify({ error: 'own_copy_first', details: { copy } }));
  };
  const { err } = await agent(root)('change', 'submit', '--title', 'Jump');
  const folder = join(cwd, 'harbour-copy');
  expect(err.join('\n')).toContain(`--dir '${folder}'`);
  await agent(root)('game', 'open', 'harbour', '--dir', folder);
  const commands = err.filter((line) => /^ {2}(?:cd|git) /u.test(line)).join('\n');
  execFileSync('sh', ['-ec', commands], { cwd: root, stdio: 'pipe' });
  expect(readFileSync(join(folder, 'src/main.js'), 'utf8')).toBe('two\n');
  expect(git(folder, 'diff', '--cached', '--name-only')).toBe('src/main.js');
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
  expect(await run('change', 'submit', '--title', 'Two')).toMatchObject({ code: 0, err: [] });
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

it('hands in names git would quote and files added against an ignore rule', async () => {
  const { open, submitted } = await studio();
  const { root, run, write } = await open('harbour');
  write('src/ein "Tor" ü.js', 'x\n');
  mkdirSync(join(root, 'dist'));
  write('dist/kept.txt', 'x\n');
  write('dist/built.js', 'x\n');
  git(root, 'add', '--force', 'dist/kept.txt');
  git(root, '-c', 'user.name=Me', '-c', 'user.email=me@example.invalid', 'commit', '-qm', 'mine');
  /* The git repository behind the test's GitHub quotes such a name, so only what is sent counts here. */
  await run('change', 'submit', '--title', 'Names');
  const [{ files }] = submitted as [{ files: { path: string; content: string }[] }];
  expect(files.map(({ path }) => path)).toEqual(['dist/kept.txt', 'src/ein "Tor" ü.js']);
  expect(Buffer.from(files[1]!.content, 'base64').toString()).toBe('x\n');
});

it.each(['../out.txt', '.git/hooks/post-checkout', '/etc/out.txt'])('refuses a source with the path %s', (path) => {
  const root = tempDir('gm-source-');
  git(root, 'init', '-q');
  const bytes = Buffer.from('x');
  const sha = createHash('sha1').update('blob 1\0x').digest('hex');
  const manifest = {
    ...{ gameId: 'g', slug: 'g', commit: 'a'.repeat(40) },
    files: [{ path, sha, mode: '100644', size: 1 }],
  };
  const ctx = { env: { PATH: process.env.PATH } } as never;
  const source = { manifest, contents: new Map([[sha, bytes]]) };
  expect(() => commitSource(ctx, { root, gitDir: join(root, '.git') }, source)).toThrow(
    /paths that git does not take/u,
  );
});

it('puts the packages of gm around a game of a shared repository, so that it installs', async () => {
  const { home, env } = await studio();
  const core = tempDir('gm-core-');
  const file = 'vendor/core/abc/gm-sdk.tgz';
  const integrity = `sha512-${createHash('sha512').update('sdk').digest('base64')}`;
  writeFileSync(join(core, 'gm-sdk.tgz'), 'sdk');
  writeFileSync(
    join(core, 'core.json'),
    JSON.stringify({ v: 1, core: { sha: 'abc', packages: { '@gm/sdk': { file, integrity } } } }),
  );
  const cwd = tempDir('gm-source-');
  const out: string[] = [];
  const ctx = { cwd, home, env, limit: 10, out: (line: string) => out.push(line), emit: () => {} };
  expect(await openGame(ctx as never, ['lantern'], {}, { core })).toBe(0);
  const around = join(cwd, 'lantern');
  expect(JSON.parse(readFileSync(join(around, 'package.json'), 'utf8'))).toMatchObject({
    pnpm: { overrides: { '@gm/sdk': `file:${file}` } },
  });
  expect(readFileSync(join(around, file), 'utf8')).toBe('sdk');
  expect(readFileSync(join(around, 'pnpm-workspace.yaml'), 'utf8')).toContain('games/*');
  expect(existsSync(join(around, 'tsconfig.base.json'))).toBe(true);
  expect(out.join('\n')).toMatch(/shares its repository[\s\S]*cd lantern\/games\/lantern[\s\S]*pnpm install/u);
});

it('sees an edit of the same size in the second the source was opened', async () => {
  const { open } = await studio();
  const { root, run, write } = await open('harbour');
  const file = join(root, 'src/main.js');
  const { mtime } = statSync(file);
  write('src/main.js', 'two\n');
  /* All that git compares before it reads a file is as it was; only the time of its index warns it. */
  git(root, 'config', 'core.trustctime', 'false');
  for (const path of [file, join(root, '.git/index')]) utimesSync(path, mtime, mtime);
  await new Promise((done) => setTimeout(done, 1100));
  expect((await run('change', 'submit', '--title', 'Two')).text).toMatch(/^handed in .* 1 file$/mu);
});
