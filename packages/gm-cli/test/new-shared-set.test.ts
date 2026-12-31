import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { EXAMPLE, host, json, OTHER, pack } from './instance-host.js';
import { makeSource, write } from './new-fixture.js';

afterEach(() => vi.unstubAllEnvs());

const SKILL = { 'skills/gm-set-example/SKILL.md': '---\nname: gm-set-example\n---\nset\n' };
const LISTED = '@gm/pack-smallscaleint';
/** What `gm new` makes, without the parts that hold the time. */
const read = (game: string, path: string) => readFileSync(join(game, path), 'utf8');

function studio() {
  const h = host();
  const { cwd, pack: skills } = makeSource();
  const create = (slug: string, set: string, ...rest: string[]) =>
    gm(['new', 'game-2d', slug, '--set', set, ...rest], {
      ...{ cwd, home: h.home },
      env: { ...h.env, GM_SKILLS_DIR: skills },
    });
  return { h, cwd, skills, create, game: (slug: string) => join(cwd, 'games', slug) };
}

it('starts a game with a set only the instance knows, and it installs offline', { timeout: 180_000 }, async () => {
  const { h, cwd, create, game } = studio();
  /* Core's release set is not asked for an adapter of the instance. */
  write(cwd, 'vendor/core-packages.json', '{}\n');
  const sha = h.instance.push(SKILL);
  const made = await create('lantern', 'example', '--family', 'pixel-art', '--instance', 'studio/shared');
  expect(made).toMatchObject({ code: 0, err: [] });

  const file = `vendor/instance/${sha.slice(0, 12)}/gm-pack-example.tgz`;
  expect(JSON.parse(read(game('lantern'), 'package.json')).dependencies).toEqual({
    [EXAMPLE]: `file:${file}`,
  });
  expect(JSON.parse(read(game('lantern'), 'vendor/instance.json')).instance.sha).toBe(sha);
  expect(JSON.parse(read(game('lantern'), 'gm.lock.json'))).toMatchObject({ set: 'example', family: 'pixel-art' });

  execFileSync('pnpm', ['install', '--offline'], { cwd, stdio: 'pipe' });
  execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd, stdio: 'pipe' });
  const script = `import('${EXAMPLE}').then(({ cell }) => console.log(cell))`;
  expect(execFileSync('node', ['-e', script], { cwd: game('lantern'), encoding: 'utf8' })).toBe('32\n');

  /* The host's record covers exactly these files, so the commit check accepts them. */
  const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  write(cwd, '.gitignore', 'node_modules\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'lantern');
  expect(readdirSync(h.records)).toHaveLength(1);
  expect(await h.run('instance-pin', '--checkout', cwd, '--folder', 'games/lantern')).toMatchObject({ code: 0 });
});

it(
  "takes the instance's adapter before core's, and core's when the instance has none",
  { timeout: 180_000 },
  async () => {
    const { h, create, game } = studio();
    const before = await create('plain', 'smallscaleint');
    const none = await create('none', 'smallscaleint', '--instance', 'studio/shared');
    expect(none.out[0]).toBe(`note: studio/shared has no ${LISTED}, so this game takes core's`);
    expect(none.out.slice(1).join()).toBe(before.out.join().replace('plain', 'none'));
    expect(read(game('none'), 'package.json')).toBe(read(game('plain'), 'package.json').replace('plain', 'none'));
    expect(existsSync(join(game('none'), 'vendor'))).toBe(false);
    expect(existsSync(h.records)).toBe(false);

    h.instance.push({
      'packages/pack-other/package.json': json(pack(LISTED)),
    });
    const own = await create('own', 'smallscaleint', '--instance', 'studio/shared');
    expect(own).toMatchObject({ code: 0, err: [] });
    expect(JSON.parse(read(game('own'), 'package.json')).dependencies[LISTED]).toMatch(/^file:vendor\/instance\//u);
  },
);

it('creates nothing when the shared repository cannot serve the set', { timeout: 180_000 }, async () => {
  const { h, cwd, skills, create, game } = studio();
  /* No skill for the set, in core or in the instance. */
  const unskilled = await create('one', 'example', '--instance', 'studio/shared');
  expect(unskilled).toMatchObject({ code: 2 });
  expect(unskilled.err[0]).toContain('style set "example" has no installed skill');

  const unknown = await create('two', 'missing', '--instance', 'studio/shared');
  expect(unknown.err[0]).toContain('unknown style set "missing"');

  const unreachable = await create('three', 'example', '--instance', 'studio/gone');
  expect(unreachable.code).toBe(1);
  expect(unreachable.err[0]).toContain('no game created: git clone failed');

  h.instance.push({
    ...SKILL,
    'packages/pack-example/package.json': json(
      pack(EXAMPLE, { peerDependencies: { [OTHER]: '>=0.0.0-0' }, devDependencies: { [OTHER]: 'workspace:*' } }),
    ),
  });
  execFileSync('pnpm', ['install', '--lockfile-only', '--offline'], { cwd: h.instance.work, stdio: 'pipe' });
  h.instance.push({ 'README.md': 'shared\n' });
  const peer = await create('four', 'example', '--instance', 'studio/shared');
  expect(peer.err[0]).toContain(`${EXAMPLE} needs ${OTHER} (>=0.0.0-0) in the game's own dependencies`);

  h.instance.push({ 'packages/pack-example/package.json': json(pack(EXAMPLE)) });
  execFileSync('pnpm', ['install', '--lockfile-only', '--offline'], { cwd: h.instance.work, stdio: 'pipe' });
  h.instance.push({ 'README.md': 'shared again\n' });
  const outside = join(h.root, 'outside');
  mkdirSync(outside);
  const template = join(cwd, 'templates/game-2d');
  symlinkSync(outside, join(template, 'vendor'));
  const linked = await create('five', 'example', '--instance', 'studio/shared');
  expect(linked.err[0]).toContain("the template's vendor is a link");
  expect(readdirSync(outside)).toEqual([]);
  rmSync(join(template, 'vendor'));
  write(template, 'vendor/instance/000000000000/x.tgz', 'planted');
  const planted = await create('five', 'example', '--instance', 'studio/shared');
  expect(planted.err[0]).toContain('the template already has a vendor folder');

  for (const slug of ['one', 'two', 'three', 'four', 'five']) expect(existsSync(game(slug))).toBe(false);
  expect(readdirSync(join(cwd, 'games'))).toEqual(['README.md']);
  expect(existsSync(h.records)).toBe(false);

  /* The operator's environment can name it too. */
  const named = await gm(['new', 'game-2d', 'six', '--set', 'missing'], {
    ...{ cwd, home: h.home },
    env: { ...h.env, GM_SKILLS_DIR: skills, OGM_SHARED_REPO: 'studio/gone' },
  });
  expect(named.err[0]).toContain('no game created: git clone failed');
  for (const [flags, reason] of [
    [['--set', 'example', '--instance', '../shared'], '--instance <owner/name> is required'],
    [['--instance', 'studio/shared'], '--instance is where the adapter of --set comes from'],
  ] as const)
    expect((await gm(['new', 'game-2d', 'six', ...flags], { cwd, env: { GM_SKILLS_DIR: skills } })).err[0]).toContain(
      reason,
    );
});

const WRITTEN = ['package.json', 'tsconfig.json', 'AGENTS.md', 'gm.lock.json'];
it.each(WRITTEN)('refuses a template whose %s leads elsewhere', async (name) => {
  const { cwd, pack } = makeSource();
  const outside = tempDir('gm-new-link-');
  write(outside, 'host-file', '{}\n');
  const template = join(cwd, 'templates/game-2d', name);
  if (existsSync(template)) renameSync(template, join(outside, 'template-file'));
  symlinkSync(join(outside, 'host-file'), template);
  const result = await gm(['new', 'game-2d', 'linked'], { cwd, env: { GM_SKILLS_DIR: pack } });
  expect(result.code).toBe(2);
  expect(result.err[0]).toContain(`the template's ${name} is a link`);
  expect(readFileSync(join(outside, 'host-file'), 'utf8')).toBe('{}\n');
  expect(existsSync(join(cwd, 'games/linked'))).toBe(false);
});

it('writes nothing when games becomes a link elsewhere while the adapter builds', { timeout: 180_000 }, async () => {
  const { h, cwd, create } = studio();
  const outside = join(h.root, 'outside');
  const games = join(cwd, 'games');
  mkdirSync(outside);
  /* The build stands in for any process that acts while it runs. */
  const swap = `import { cpSync, renameSync, symlinkSync } from 'node:fs';
cpSync('src', 'dist', { recursive: true });
renameSync(${JSON.stringify(games)}, ${JSON.stringify(`${games}-before`)});
symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(games)});
`;
  h.instance.push({ ...SKILL, 'packages/pack-example/build.mjs': swap });
  const result = await create('moved', 'example', '--instance', 'studio/shared');
  expect(readdirSync(outside)).toEqual([]);
  expect(result.code).toBe(2);
  expect(result.err[0]).toContain(`${games} changed while gm new ran`);
  expect(readdirSync(`${games}-before`)).toEqual(['README.md']);
  expect(existsSync(h.records)).toBe(false);
});

it('leaves nothing elsewhere when games becomes a link while the game is put together', async () => {
  const { cwd, pack } = makeSource({ '@gm/sdk': 'workspace:*' });
  const outside = tempDir('gm-new-outside-');
  const games = join(cwd, 'games');
  const release = join(cwd, 'vendor/core-packages.json');
  const core = {
    ...{ sha: '3cef9ec65caaf2dfa51649cc8befb9a916c8487b', registry: 'https://registry.npmjs.org' },
    ...{ scope: '@open-game-maker', packages: { '@gm/sdk': '1.0.0' } },
  };
  /* The command waits at this pipe with the game half made, until the swap is done. */
  mkdirSync(join(cwd, 'vendor'));
  execFileSync('mkfifo', [release]);
  const swap = setInterval(() => {
    const staging = readdirSync(games).find((name) => name.startsWith('.gm-new-stage-'));
    if (!staging) return;
    clearInterval(swap);
    renameSync(join(games, staging), join(outside, staging));
    renameSync(games, `${games}-before`);
    symlinkSync(outside, games);
    writeFileSync(release, JSON.stringify({ v: 1, core }));
  }, 1);
  const result = await gm(['new', 'game-2d', 'moved'], { cwd, env: { GM_SKILLS_DIR: pack } });
  clearInterval(swap);
  expect(readdirSync(outside)).toEqual([]);
  expect(result.code).toBe(2);
  expect(result.err[0]).toContain(`${games} changed while gm new ran`);
});

it('does not look for broken links behind a link to a folder', async () => {
  const { cwd, pack } = makeSource();
  const beside = join(cwd, 'packages/beside');
  mkdirSync(beside);
  symlinkSync('gone', join(beside, 'broken'));
  symlinkSync(beside, join(cwd, 'templates/game-2d/src/beside'));
  const result = await gm(['new', 'game-2d', 'linked'], { cwd, env: { GM_SKILLS_DIR: pack } });
  expect(result).toMatchObject({ code: 0, err: [] });
});

it('does not speak of a shared repository when no set is asked for', async () => {
  const { cwd, pack } = makeSource();
  const env = { GM_SKILLS_DIR: pack, OGM_SHARED_REPO: 'studio/shared' };
  const result = await gm(['new', 'game-2d', 'plain', '--set', ''], { cwd, env });
  expect(result).toMatchObject({ code: 0, err: [] });
  expect(result.out).toEqual([expect.stringContaining('created ')]);
});

it.each([
  ['notes.md', 'gone'],
  ['src/notes.md', 'gone'],
  ['src/loop', 'loop'],
])('refuses a template whose %s is a broken link', async (name, target) => {
  const { cwd, pack } = makeSource();
  symlinkSync(target, join(cwd, 'templates/game-2d', name));
  const result = await gm(['new', 'game-2d', 'broken'], { cwd, env: { GM_SKILLS_DIR: pack } });
  expect(result).toMatchObject({
    code: 2,
    err: [`the template's ${name} is a broken link. Try: hold the file itself in the template`],
  });
  expect(readdirSync(join(cwd, 'games'))).toEqual(['README.md']);
});
