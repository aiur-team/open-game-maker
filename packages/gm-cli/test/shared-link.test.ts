import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, relative } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { assertPublishCheckout } from '../src/publish-worktree.js';
import { gm } from './helpers.js';
import { EXAMPLE, host, json, lock, manifest, pack } from './instance-host.js';
import { git, operatorGame } from './publish-game-fixture.js';

afterEach(() => vi.unstubAllEnvs());

const SIDE = '@gm/pack-side';
/** A game that pins two packages of its instance: one of them reads the other, as an adapter reads the engine. */
async function pinnedGame() {
  const h = host();
  h.instance.push({
    'packages/pack-side/package.json': json(
      pack(SIDE, { peerDependencies: { [EXAMPLE]: '>=0.0.0-0' }, devDependencies: { [EXAMPLE]: 'workspace:*' } }),
    ),
    'packages/pack-side/build.mjs': readFileSync(join(h.instance.work, 'packages/pack-example/build.mjs'), 'utf8'),
    'packages/pack-side/src/index.js': `export { cell as seen } from '${EXAMPLE}';\n`,
  });
  execFileSync('pnpm', ['install', '--offline', '--no-frozen-lockfile'], { cwd: h.instance.work, stdio: 'pipe' });
  h.instance.push({ '.gitignore': 'node_modules\ndist\n' });
  const games = h.repository('studio/games', {
    'pnpm-lock.yaml': lock('.', 'games/lantern', 'games/harbor'),
    'package.json': manifest('games'),
    'pnpm-workspace.yaml': "packages:\n  - 'games/*'\n",
    'games/lantern/package.json': manifest('lantern'),
    /* What gm new makes: a game without a source manifest. */
    'games/lantern/gm.lock.json': '{"v":1}\n',
    'games/lantern/src/main.js': '',
    'games/harbor/package.json': manifest('harbor'),
    '.gitignore': 'node_modules/\ndist/\n',
  });
  const pin = await h.run(
    'instance-pin',
    '--checkout',
    games.work,
    '--folder',
    'games/lantern',
    '--add',
    `${EXAMPLE},${SIDE}`,
  );
  expect(pin).toMatchObject({ code: 0, err: [] });
  const commit = games.push({});
  execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: games.work, stdio: 'pipe' });
  const game = join(games.work, 'games/lantern');
  const run = (...args: string[]) => gm(args, { cwd: game, home: h.home, env: h.env });
  const cells = (cwd = game) => {
    const script = `Promise.all([import('${EXAMPLE}'), import('${SIDE}')]).then(([a, b]) => console.log(a.cell, b.seen))`;
    return execFileSync('node', ['-e', script], { cwd, encoding: 'utf8' }).trim();
  };
  const change = (path: string, text: string) =>
    writeFileSync(join(h.instance.work, 'packages/pack-example', path), text);
  return { h, games, game, commit, run, cells, change };
}

it(
  'puts a local change into one game, for every package that uses it, and takes it out again',
  { timeout: 240_000 },
  async () => {
    const { h, games, game, commit, run, cells, change } = await pinnedGame();
    expect(cells()).toBe('32 32');
    change('src/index.js', 'export const cell = 48;\n');
    mkdirSync(join(game, 'node_modules/.vite/deps'), { recursive: true });
    const linked = await run('shared', 'link', EXAMPLE, '--from', h.instance.work);
    expect(linked).toMatchObject({ code: 0, err: [] });
    expect(cells()).toBe('48 48');
    expect(existsSync(join(game, 'node_modules/.vite'))).toBe(false);
    change('src/index.js', 'export const cell = 64;\n');
    expect((await run('shared', 'link', EXAMPLE, '--from', h.instance.work)).code).toBe(0);
    expect(cells()).toBe('64 64');

    /* Nothing of it can be committed, and a commit made now still builds with the pinned package. */
    expect(git(games.work, 'status', '--porcelain')).toBe('');
    games.push({ 'games/lantern/notes.md': 'while linked\n' });
    expect(git(games.work, 'diff', '--name-only', commit, 'HEAD')).toBe('games/lantern/notes.md');
    const fresh = join(h.root, 'fresh');
    execFileSync('git', ['clone', '-q', games.bare, fresh]);
    execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: fresh, stdio: 'pipe' });
    expect(cells(join(fresh, 'games/lantern'))).toBe('32 32');

    /* No command vouches for a game of this checkout or makes something of it that leaves this machine. */
    const sibling = join(games.work, 'games/harbor');
    for (const folder of [game, sibling]) {
      mkdirSync(join(folder, 'dist'));
      writeFileSync(join(folder, 'dist/index.html'), 'holds 64');
    }
    const refused = async (args: string[], cwd = game) => {
      const result = await gm(args, { cwd, home: h.home, env: h.env });
      expect([args.join(' '), result.code, result.err.join()]).toEqual([
        args.join(' '),
        2,
        expect.stringContaining(
          `${EXAMPLE} is a local build in ${games.work}, not the pinned version. Try: gm shared unlink`,
        ),
      ]);
    };
    const all = [['check'], ['publish', 'lantern', '--check'], ['export', '--profile', 'mini'], ['export', 'html']];
    for (const args of all) await refused(args);
    for (const cwd of [sibling, join(game, 'src'), games.work]) await refused(['check'], cwd);
    await refused(['publish', 'lantern', '--check', '--checkout', games.work], h.root);
    await refused(['export', 'html', '--dist', join(game, 'dist')], h.root);
    const api = createServer((_request, response) =>
      response.end(JSON.stringify(operatorGame('games/lantern', games.work, commit))),
    );
    await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
    const address = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    const env = { ...h.env, OGM_INTERNAL_TOKEN: 'fixture-token-for-tests' };
    const published = await gm(['publish', 'blobs', '--api', address], { cwd: h.root, home: h.home, env });
    api.close();
    expect(published.err.join()).toContain('is a local build');

    /* An install in between takes the link away, but not what was built with it. */
    rmSync(join(games.work, 'node_modules'), { recursive: true });
    rmSync(join(game, 'node_modules'), { recursive: true });
    execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: games.work, stdio: 'pipe' });
    expect(cells()).toBe('32 32');
    for (const args of all) await refused(args);
    expect((await run('shared', 'link', EXAMPLE, '--from', h.instance.work)).code).toBe(0);
    expect(cells()).toBe('64 64');

    const inside = { cwd: join(game, 'src'), home: h.home, env: h.env };
    expect(await gm(['shared', 'unlink'], inside)).toMatchObject({
      code: 0,
      out: [`unlinked ${EXAMPLE}; build again`],
    });
    expect(cells()).toBe('32 32');
    for (const folder of [game, sibling]) expect(existsSync(join(folder, 'dist'))).toBe(false);
    /* Past the refusal: it looks for the build, which is gone. */
    await expect(run('export', 'html')).rejects.toThrow('ENOENT');
    expect(await run('shared', 'unlink')).toMatchObject({ code: 0, out: ['no links'] });
  },
);

it('leaves the pinned package in place when a link cannot work', { timeout: 240_000 }, async () => {
  const { h, games, run, cells, change } = await pinnedGame();
  const link = (name = EXAMPLE, from = h.instance.work) => run('shared', 'link', name, '--from', from);
  change('build.mjs', "throw new Error('does not compile');\n");
  expect((await link()).err.join()).toContain('does not build');
  git(h.instance.work, 'checkout', '-q', '.');
  change('package.json', json(pack(EXAMPLE, { dependencies: { zod: '4.6.7' } })));
  expect((await link()).err.join()).toContain('now needs zod@4.6.7, which a link cannot install');
  git(h.instance.work, 'checkout', '-q', '.');
  expect((await link('@gm/pack-absent')).err.join()).toContain('@gm/pack-absent is not installed');
  expect((await link('zod')).err.join()).toContain('zod is no shared package of a game');
  expect((await link('@gm/../../x')).err.join()).toContain('is no shared package');
  writeFileSync(join(games.work, '.gitignore'), 'dist/\n');
  expect((await link()).err.join()).toContain('git does not ignore');
  writeFileSync(join(games.work, '.gitignore'), 'node_modules/\ndist/\n');
  expect(cells()).toBe('32 32');
  expect(await run('shared', 'unlink')).toMatchObject({ out: ['no links'] });
});

it(
  'recovers from an interruption, and touches nothing outside the installed packages',
  { timeout: 240_000 },
  async () => {
    const { h, games, game, run, cells, change } = await pinnedGame();
    change('src/index.js', 'export const cell = 48;\n');
    const link = () => run('shared', 'link', EXAMPLE, '--from', h.instance.work);
    const folder = realpathSync(join(game, 'node_modules', EXAMPLE));
    await link();
    /* Stopped between taking the linked copy away and putting the pinned one back, or in the middle of a link. */
    rmSync(folder, { recursive: true });
    expect((await run('check')).err.join()).toContain('is a local build');
    expect((await run('shared', 'unlink')).code).toBe(0);
    expect(cells()).toBe('32 32');
    expect(
      readdirSync(dirname(folder)).filter((name) => name.startsWith('.gm-') || name.includes('.gm-installed')),
    ).toEqual([]);

    /* A record that names another folder, and a dist that git holds. */
    await link();
    const notes = join(games.work, '.git/ogm-shared-links');
    const record = join(notes, readdirSync(notes)[0]!);
    const source = join(games.work, 'games/lantern/src');
    const text = readFileSync(record, 'utf8');
    mkdirSync(`${source}.gm-installed`);
    writeFileSync(record, text.replace(relative(games.work, folder), 'games/lantern/src'));
    expect((await run('shared', 'unlink')).err.join()).toContain('is not a package installed in this checkout');
    expect(existsSync(join(source, 'main.js'))).toBe(true);
    rmSync(`${source}.gm-installed`, { recursive: true });
    writeFileSync(record, text);
    writeFileSync(join(games.work, '.gitignore'), 'node_modules/\n');
    mkdirSync(join(game, 'dist'));
    expect((await run('shared', 'unlink')).err.join()).toContain('may hold the linked code; delete it');
    expect((await run('check')).err.join()).toContain('is a local build');
    renameSync(join(game, 'dist'), join(h.root, 'dist'));
    expect((await run('shared', 'unlink')).code).toBe(0);
    expect(cells()).toBe('32 32');
  },
);

it(
  'covers two links at once, a checkout that moves, and a game that lies elsewhere',
  { timeout: 240_000 },
  async () => {
    const { h, games, run, change } = await pinnedGame();
    change('src/index.js', 'export const cell = 48;\n');
    writeFileSync(join(h.instance.work, 'packages/pack-side/src/index.js'), 'export const seen = 77;\n');
    const link = (name: string) => run('shared', 'link', name, '--from', h.instance.work);
    const twice = await Promise.all([link(EXAMPLE), link(EXAMPLE)]);
    expect(twice.map(({ code }) => code).sort()).toEqual([0, 1]);
    expect(twice.flatMap(({ err }) => err).join()).toContain('another gm shared command works on this checkout');
    /* A lock that a killed command left. */
    writeFileSync(join(games.work, '.git/ogm-shared-links.lock'), '999999999');
    expect((await link(SIDE)).code).toBe(0);

    const other = join(games.work, 'other/deep');
    mkdirSync(join(other, 'dist'), { recursive: true });
    writeFileSync(join(other, 'package.json'), manifest('deep'));
    /* Another way to the same folders, and an installation copied to where no note is. */
    const alias = join(h.root, 'alias');
    symlinkSync(games.work, alias);
    expect(() => assertPublishCheckout(alias)).toThrow('is a local build');
    const lantern = join(h.root, 'lantern');
    symlinkSync(join(games.work, 'games/lantern'), lantern);
    mkdirSync(join(games.work, 'games/lantern/dist'));
    const html = ['export', 'html', '--dist', join(lantern, 'dist')];
    expect((await gm(html, { cwd: h.root, home: h.home, env: h.env })).err.join()).toContain('is a local build');
    const copy = join(h.root, 'copy');
    mkdirSync(join(copy, 'node_modules/@gm/pack-example'), { recursive: true });
    writeFileSync(join(copy, 'node_modules/@gm/pack-example/.gm-shared-link'), '');
    expect(() => assertPublishCheckout(copy)).toThrow('is a local build');
    mkdirSync(join(copy, '.git'));
    writeFileSync(join(copy, '.git/HEAD'), 'broken');
    expect(() => assertPublishCheckout(copy)).toThrow('git cannot read the checkout');

    /* Git does not list the game any more; the note still names it. */
    writeFileSync(join(games.work, '.git/info/exclude'), 'games/lantern/\n');
    git(games.work, 'rm', '-rq', '--cached', 'games/lantern');
    const moved = `${games.work}-moved`;
    renameSync(games.work, moved);
    const game = join(moved, 'games/lantern');
    const there = (...args: string[]) => gm(args, { cwd: game, home: h.home, env: h.env });
    expect((await there('check')).err.join()).toContain('is a local build');
    expect((await there('shared', 'unlink')).code).toBe(0);
    const script = `Promise.all([import('${EXAMPLE}'), import('${SIDE}')]).then(([a, b]) => console.log(a.cell, b.seen))`;
    expect(execFileSync('node', ['-e', script], { cwd: game, encoding: 'utf8' })).toBe('32 32\n');
    for (const folder of ['other/deep', 'games/lantern']) expect(existsSync(join(moved, folder, 'dist'))).toBe(false);
  },
);
