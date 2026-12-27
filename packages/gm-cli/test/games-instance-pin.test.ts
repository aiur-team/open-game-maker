import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { env as hostEnv } from 'node:process';

import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN, readInstancePin } from '@ogm/game-repo-template/instance-pin-record';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

const EXAMPLE = '@gm/pack-example';
const OTHER = '@gm/pack-other';
afterEach(() => vi.unstubAllEnvs());

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const pack = (name: string, extra: object = {}) => ({
  name,
  ...{ version: '0.0.0', private: true, type: 'module', exports: './dist/index.js' },
  scripts: { build: 'node build.mjs' },
  ...extra,
});
const BUILD = "import { cpSync } from 'node:fs';\ncpSync('src', 'dist', { recursive: true });\n";

/** GitHub as local folders, a `gh` that keeps its calls, and a host home. Git, pnpm and tar are the real ones. */
function host() {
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

const manifest = (name: string) => json({ name: `@game/${name}`, private: true, type: 'module' });
const lock = (...importers: string[]) =>
  `lockfileVersion: '9.0'\n\nimporters:\n${importers.map((name) => `\n  ${name}: {}\n`).join('')}`;
const shared = {
  'pnpm-lock.yaml': lock('.', 'games/lantern', 'games/harbor'),
  'package.json': manifest('games'),
  'pnpm-workspace.yaml': "packages:\n  - 'games/*'\n",
  'games/lantern/package.json': manifest('lantern'),
  'games/lantern/gm.manifest.json': '{}\n',
  'games/harbor/package.json': manifest('harbor'),
  'games/harbor/gm.manifest.json': '{}\n',
};
const overlay = {
  'ogm/gm.manifest.json': '{}\n',
  'ogm/package.json': manifest('grove'),
  'ogm/pnpm-lock.yaml': lock('.'),
};
const single = { 'pnpm-lock.yaml': lock('.'), 'package.json': manifest('meadow'), 'gm.manifest.json': '{}\n' };

/** Vendors packages in a checkout with the command itself and commits the result to its main. */
async function adopt(
  h: ReturnType<typeof host>,
  repo: { work: string; push(files: object): string },
  folder: string,
  add: string,
) {
  const result = await h.run('instance-pin', '--checkout', repo.work, '--folder', folder, '--add', add);
  expect(result).toMatchObject({ code: 0, err: [] });
  return repo.push({});
}

describe.each([
  ['a shared repository', shared, 'games/lantern'],
  ['its own repository', single, '.'],
] as const)('gm games instance-pin for a game in %s', (_name, files, folder) => {
  it(
    'vendors a package that installs without the instance repository, and records it',
    { timeout: 180_000 },
    async () => {
      const h = host();
      const games = h.repository('studio/games', files);
      await adopt(h, games, folder, EXAMPLE);
      const game = join(games.work, folder);
      const pin = readInstancePin(readFileSync(join(game, INSTANCE_PIN.path), 'utf8'));
      expect(pin).toMatchObject({ sha: h.instance.first, packages: { [EXAMPLE]: { bytes: expect.any(Number) } } });
      const file = `vendor/instance/${h.instance.first.slice(0, 12)}/gm-pack-example.tgz`;
      expect(JSON.parse(readFileSync(join(game, 'package.json'), 'utf8')).dependencies).toEqual({
        [EXAMPLE]: `file:${file}`,
      });
      expect(readFileSync(join(games.work, 'pnpm-lock.yaml'), 'utf8')).toContain(
        `tarball: file:${folder === '.' ? '' : `${folder}/`}${file}`,
      );
      expect(readdirSync(h.records)).toHaveLength(1);

      execFileSync('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: games.work, stdio: 'pipe' });
      const script = `import('${EXAMPLE}').then(({ cell }) => console.log(cell))`;
      expect(execFileSync('node', ['-e', script], { cwd: game, encoding: 'utf8' })).toBe('32\n');
      expect(await h.run('instance-pin', '--checkout', games.work, '--folder', folder)).toMatchObject({ code: 0 });

      games.push({ [join(folder, file)]: 'packed by the game' });
      const result = await h.run('instance-pin', '--checkout', games.work, '--folder', folder, '--json');
      expect(result.code).toBe(1);
      expect(JSON.parse(result.out.join(''))).toMatchObject({
        matches: false,
        problem: `${file} does not match the host build of instance ${h.instance.first.slice(0, 12)}`,
      });
    },
  );
});

it(
  'refuses a pinned commit that is not on the instance main, before running any of it',
  { timeout: 180_000 },
  async () => {
    const h = host();
    const games = h.repository('studio/games', single);
    await adopt(h, games, '.', EXAMPLE);
    git(h.instance.work, 'commit', '-q', '--allow-empty', '-m', 'side');
    const side = git(h.instance.work, 'rev-parse', 'HEAD');
    git(h.instance.work, 'push', '-q', h.instance.bare, 'HEAD:side');
    const pin = readFileSync(join(games.work, INSTANCE_PIN.path), 'utf8');
    games.push({ [INSTANCE_PIN.path]: pin.replace(h.instance.first, side) });
    const result = await h.run('instance-pin', '--checkout', games.work);
    expect(result.code).toBe(1);
    expect(result.err.join()).toContain(`instance ${side.slice(0, 12)} is not on the main of its repository`);
    expect(readdirSync(h.records)).toHaveLength(1);
  },
);

it.each<[string, Record<string, string>, RegExp]>([
  ['pack bytes', { 'packages/pack-example/src/hero.png': 'pixels' }, /would pack dist\/hero\.png, which is not code/u],
  [
    'pack bytes under a code name',
    { 'packages/pack-example/src/hero.js': 'a\0b' },
    /would pack dist\/hero\.js, which is not code/u,
  ],
  [
    'a dependency on the engine that a game could not share',
    {
      'packages/pack-example/package.json': json(pack(EXAMPLE, { dependencies: { '@gm/pack-other': 'workspace:*' } })),
    },
    /depends on @gm\/pack-other@workspace:\*; use an exact npm version/u,
  ],
  [
    'a peer the game does not have',
    { 'packages/pack-example/package.json': json(pack(EXAMPLE, { peerDependencies: { '@gm/sdk': '>=0.0.0-0' } })) },
    /needs @gm\/sdk .* in the game's own dependencies/u,
  ],
])('does not vendor a package with %s', { timeout: 180_000 }, async (_name, change, reason) => {
  const h = host();
  const lock = readFileSync(join(h.instance.work, 'pnpm-lock.yaml'), 'utf8');
  h.instance.push(change);
  if (change['packages/pack-example/package.json']) {
    execFileSync('pnpm', ['install', '--lockfile-only', '--config.auto-install-peers=false'], { cwd: h.instance.work });
    const next = readFileSync(join(h.instance.work, 'pnpm-lock.yaml'), 'utf8');
    if (next !== lock) h.instance.push({ '.npmrc': 'auto-install-peers=false\n' });
  }
  const games = h.repository('studio/games', single);
  const result = await h.run('instance-pin', '--checkout', games.work, '--add', EXAMPLE);
  expect(result.err.join()).toMatch(reason);
  expect(result.code).toBe(1);
  expect(existsSync(h.records)).toBe(false);
  expect(git(games.work, 'status', '--porcelain')).toBe('');
});

it(
  'locks a hostile game without its settings, its package manager or the host home',
  { timeout: 180_000 },
  async () => {
    const h = host();
    const hostile = { ...JSON.parse(manifest('meadow')), packageManager: 'pnpm@http://127.0.0.1:9/p.tgz' };
    const games = h.repository('studio/games', {
      ...single,
      'package.json': json(hostile),
      '.npmrc': 'proxy=http://127.0.0.1:9\nregistry=http://registry.npmjs.org/\n',
      '.corepack.env': 'COREPACK_ENABLE_UNSAFE_CUSTOM_URLS=1\n',
      '.pnpmfile.cjs': 'throw new Error("ran");\n',
    });
    await adopt(h, games, '.', EXAMPLE);
    const started = readFileSync(h.started, 'utf8');
    expect(started).toContain('COREPACK_ENABLE_PROJECT_SPEC=0');
    expect(started).toContain('./.npmrc');
    expect(started).not.toMatch(/packageManager|corepack\.env|pnpmfile\.cjs/u);
    expect(started).not.toContain(`HOME=${h.home}\n`);
    expect(JSON.parse(readFileSync(join(games.work, 'package.json'), 'utf8'))).toMatchObject(hostile);
  },
);

it.each<[string, (work: string, host: string) => void, RegExp]>([
  [
    'its package.json',
    (work, target) => {
      writeFileSync(join(target, 'package.json'), '{}');
      rmSync(join(work, 'package.json'));
      symlinkSync(join(target, 'package.json'), join(work, 'package.json'));
    },
    /package\.json is a link/u,
  ],
  ['its vendor folder', (work, target) => symlinkSync(target, join(work, 'vendor')), /vendor is a link/u],
  [
    'an archive outside the checkout',
    (work) =>
      writeFileSync(join(work, 'package.json'), json({ name: 'x', dependencies: { x: 'file:../../host/x.tgz' } })),
    /is outside the folder of the lockfile/u,
  ],
])(
  'does not follow a game that leads out of its checkout through %s',
  { timeout: 180_000 },
  async (_name, lead, reason) => {
    const h = host();
    const games = h.repository('studio/games', single);
    const target = join(h.root, 'host');
    mkdirSync(join(target, 'instance'), { recursive: true });
    writeFileSync(join(target, 'instance/keep'), 'host file');
    lead(games.work, target);
    const result = await h.run('instance-pin', '--checkout', games.work, '--add', EXAMPLE);
    expect(result.err.join()).toMatch(reason);
    expect(readdirSync(join(target, 'instance'))).toEqual(['keep']);
    expect(existsSync(join(target, 'instance.json'))).toBe(false);
  },
);

describe('gm games instance-update', () => {
  async function adopted() {
    const h = host();
    const games = h.repository('studio/games', shared);
    const meadow = h.repository('studio/meadow', single);
    const grove = h.repository('studio/grove', overlay);
    await adopt(h, games, 'games/lantern', `${EXAMPLE},${OTHER}`);
    await adopt(h, games, 'games/harbor', OTHER);
    await adopt(h, meadow, '.', EXAMPLE);
    await adopt(h, grove, '.', EXAMPLE);
    const update = async (...args: string[]) => {
      const result = await h.run('instance-update', '--games', 'studio/games,studio/meadow', '--json', ...args);
      expect(result.err).toEqual([]);
      const { updates } = JSON.parse(result.out.join('')) as { updates: { folder: string; status: string }[] };
      return Object.fromEntries(updates.map(({ folder, status }) => [folder || 'meadow', status]));
    };
    const branches = (repo: { bare: string }) => git(repo.bare, 'branch', '--format=%(refname:short)').split('\n');
    return { ...h, games, meadow, grove, update, branches };
  }

  it('opens one pull request for each game whose package changed', { timeout: 300_000 }, async () => {
    const h = await adopted();
    const next = h.instance.push({ 'packages/pack-example/src/index.js': 'export const cell = 48;\n' });
    const plan = { 'games/lantern': 'would-open', 'games/harbor': 'current', meadow: 'would-open' };
    expect(await h.update()).toEqual(plan);
    expect(h.branches(h.games)).toEqual(['main']);
    expect(h.ghCalls().filter((call) => call.startsWith('pr create'))).toEqual([]);

    expect(await h.update('--apply', '--hold', 'meadow')).toEqual({
      ...plan,
      'games/lantern': 'opened',
      meadow: 'held',
    });
    const branch = `instance-update/lantern/${next.slice(0, 12)}`;
    expect(h.branches(h.games)).toEqual([branch, 'main']);
    expect(h.branches(h.meadow)).toEqual(['main']);
    const changed = git(h.games.bare, 'diff', '--name-only', '--no-renames', 'main', branch).split('\n');
    expect(changed.filter((path) => path !== 'pnpm-lock.yaml' && !path.startsWith('games/lantern/'))).toEqual([]);
    /* Both packages move together, and the host has the record before the check asks for it. */
    const pin = readInstancePin(git(h.games.bare, 'show', `${branch}:games/lantern/vendor/instance.json`));
    expect([pin.sha, Object.keys(pin.packages)]).toEqual([next, [EXAMPLE, OTHER]]);
    git(h.games.work, 'fetch', '-q', h.games.bare, branch);
    const check = ['--checkout', h.games.work, '--folder', 'games/lantern', '--sha', 'FETCH_HEAD'];
    expect(await h.run('instance-pin', ...check)).toMatchObject({ code: 0 });
  });

  it(
    'leaves a game with an open update alone, and a commit that changes no package',
    { timeout: 300_000 },
    async () => {
      const h = await adopted();
      h.instance.push({ 'README.md': 'words\n' });
      expect(await h.update('--apply')).toEqual({
        'games/lantern': 'current',
        'games/harbor': 'current',
        meadow: 'current',
      });
      h.instance.push({ 'packages/pack-other/src/index.js': 'export const cell = 8;\n' });
      writeFileSync(
        h.pulls,
        json([{ headRefName: 'instance-update/harbor/0123456789ab', url: 'https://example.invalid/7' }]),
      );
      expect(await h.update()).toEqual({
        'games/lantern': 'would-open',
        'games/harbor': 'pull-open',
        meadow: 'current',
      });
    },
  );
});
