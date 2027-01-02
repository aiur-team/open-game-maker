import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CopyRefusedError,
  CopyTooLargeError,
  historyCopier,
  refusesTheApp,
  upstreamCopier,
} from '../src/copy-history.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copy-history-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=studio', '-c', 'user.email=studio@example.test', ...args], {
    encoding: 'utf8',
  }).trim();

type Files = Record<string, string | Buffer | null>;
const sha256 = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');
const BLOCKED = Buffer.from([0, 1, 2, 3]);
const identity = { name: 'studio', email: 'studio@example.test' };

/** Two bare repositories, and a function that commits files to the original and gives the commit. */
function world() {
  for (const name of ['original', 'fork']) execFileSync('git', ['init', '-q', '--bare', join(root, `${name}.git`)]);
  const work = join(root, 'work');
  execFileSync('git', ['clone', '-q', join(root, 'original.git'), work], { stdio: 'ignore' });
  const commit = (files: Files, message = 'work', ...by: string[]) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      if (content === null) rmSync(join(work, path));
      else writeFileSync(join(work, path), content);
    }
    git(work, 'add', '-A');
    git(work, 'commit', '-qm', message, ...by);
    git(work, 'push', '-qf', 'origin', 'HEAD:refs/heads/main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const owners: string[] = [];
  const options = {
    token: async (owner: string) => {
      owners.push(owner);
      return 'secret-token';
    },
    url: ({ name }: { name: string }) => join(root, `${name}.git`),
    temporary: () => mkdtempSync(`${join(root, 'tmp')}-`),
    blocklist: async (): Promise<ReadonlySet<string> | null> => new Set([sha256(BLOCKED)]),
    names: async () => ['Robin Maker'],
    reviewed: (() => []) as (gameId: string) => { path: string; sha256: string }[],
  };
  const copy = (sha: string, { owner = 'studio', without = [] as string[], visibility = 'private' as const } = {}) =>
    historyCopier(options)(
      { owner: 'studio', name: 'original', visibility, gameId: 'g_original', sha },
      { owner, name: 'fork' },
      { without, message: 'fork: g_original', identity },
    );
  return { commit, copy, options, owners };
}
const fork = (...args: string[]) => git(join(root, 'fork.git'), ...args);
const lock = (...assets: object[]) => JSON.stringify({ assets });

it('brings one commit with its whole history, under a name that starts no workflow', async () => {
  const { commit, copy, owners } = world();
  const [first, released, later] = ['one', 'two', 'three'].map((title) => commit({ 'title.txt': title }));
  expect(await copy(released!)).toEqual({ sha: released, pastLeft: undefined });
  await copy(released!);

  expect(fork('for-each-ref', '--format=%(refname) %(objectname)')).toBe(`refs/ogm/forked-from ${released}`);
  expect(fork('rev-list', released!).split('\n')).toEqual([released, first]);
  expect(() => fork('cat-file', '-e', later!)).toThrow();
  expect(owners).toEqual(['studio', 'studio', 'studio', 'studio']);
  expect(readdirSync(root).filter((name) => name.startsWith('tmp-'))).toEqual([]);

  const failed = await copy('f'.repeat(40)).catch((error: unknown) => String(error));
  expect(failed).toContain('git fetch failed');
  expect(failed).not.toContain('secret-token');
});

/* What an old commit holds, and what the release does with it. */
const token = `ghp_${'a1B2'.repeat(9)}`;
const random = ['q7Zx9Lm2', 'Vb4Nc8Kd', '1Hs6Jf3G', 't5Rw0Pyu'].join('');
const street = 'Live at 12 Maple Street';
const paid = 'paid picture';
const FINDINGS: [string, Files, Files, string, string][] = [
  [
    'a key, even in a package of ours',
    { 'vendor/core/a.js': token },
    { 'vendor/core/a.js': '' },
    'key',
    'vendor/core/a.js',
  ],
  ['a key in a language without a rule of its own', { 'main.lua': token }, { 'main.lua': '' }, 'key', 'main.lua'],
  ['a key file', { '.env': 'A=1' }, { '.env': null }, 'key', '.env'],
  ['a random string', { 'a.ts': random }, { 'a.ts': '' }, 'random', 'a.ts'],
  ['a blocked file', { 'art/a.png': BLOCKED }, { 'art/a.png': null }, 'asset', 'art/a.png'],
  [
    'an asset that its list kept to one game',
    {
      'art/a.txt': paid,
      'assets.lock.json': lock({ id: 'a', sha256: sha256(paid), rights: { redistribution: 'none' } }),
    },
    { 'art/a.txt': null, 'assets.lock.json': lock() },
    'asset',
    'art/a.txt',
  ],
  ['an address', { 'a.lua': street }, { 'a.lua': '' }, 'personal', 'a.lua'],
  ['an email address', { 'a.lua': 'robin@maker.dev' }, { 'a.lua': '' }, 'personal', 'a.lua'],
  ['the name of a player', { 'a.lua': 'by Robin Maker' }, { 'a.lua': '' }, 'personal', 'a.lua'],
];
it.each(FINDINGS)(
  'gives the copy one clean commit after %s was taken out',
  async (_name, before, after, what, path) => {
    const { commit, copy } = world();
    commit({ 'main.txt': 'game' });
    const old = commit(before);
    const released = commit({ ...after, 'saves/slot.json': '{}', 'saves/[a]*.json': '{ }' });
    const result = await copy(released, { without: ['saves/slot.json', 'saves/[a]*.json'] });
    expect(result.pastLeft?.found).toContainEqual({ path, commit: old, sha256: expect.any(String), what });

    /* The release's files, one commit of the studio, and nothing else of the original in the whole repository. */
    expect(fork('for-each-ref', '--format=%(refname) %(objectname)')).toBe(`refs/ogm/forked-from ${result.sha}`);
    expect(fork('log', '--format=%an|%cn|%P|%s', result.sha)).toBe('studio|studio||fork: g_original');
    const files = fork('ls-tree', '-r', '--name-only', result.sha).split('\n');
    expect(files).toContain('main.txt');
    expect(files.filter((name) => name.startsWith('saves/'))).toEqual([]);
    const objects = fork('cat-file', '--batch-all-objects', '--batch-check=%(objecttype)').split('\n');
    expect(objects.filter((type) => type === 'commit')).toHaveLength(1);
    expect(() => fork('cat-file', '-e', old)).toThrow();
  },
);

const HARMLESS: [string, Files, Files][] = [
  ['an address that the release still has', { 'a.lua': street }, { 'a.lua': `-- moved\n${street.toUpperCase()}` }],
  ['the same file under another name', { 'a.lua': street }, { 'a.lua': null, 'b.lua': street }],
  ['a licence with its author’s contact', { 'LICENSE.txt': 'a@author.dev' }, { 'LICENSE.txt': '' }],
  ['the hashes of a package list', { 'pnpm-lock.yaml': random }, { 'pnpm-lock.yaml': '' }],
  ['an old package of ours', { 'ogm/vendor/core/a.js': random }, { 'ogm/vendor/core/a.js': '' }],
  ['a placeholder', { 'a.ts': 'OGM_CORE=<core checkout> node a.ts' }, { 'a.ts': '' }],
  ['an example of a key file', { '.env.example': 'A=' }, { '.env.example': null }],
  [
    'an asset that is free',
    {
      'art/a.txt': paid,
      'assets.lock.json': lock({ id: 'a', sha256: sha256(paid), rights: { redistribution: 'free' } }),
    },
    { 'art/a.txt': null },
  ],
];
it.each(HARMLESS)('keeps the history with %s', async (_name, before, after) => {
  const { commit, copy } = world();
  commit(before);
  const released = commit(after);
  expect(await copy(released)).toEqual({ sha: released, pastLeft: undefined });
});

/* What tells of a commit that a copy starts without the history; `git` arguments come last. */
const PNG = Buffer.from([0, 9, 9, 9]);
const LISTED = lock({ id: 'a', sha256: sha256(PNG), rights: { redistribution: 'free' } });
const TIGHT: [string, Parameters<ReturnType<typeof world>['commit']>[], string, string][] = [
  ['a file that stays with its working copy', [[{ 'saves/slot.json': '{}' }]], 'excluded', 'saves/slot.json'],
  ['one that was there once', [[{ '.gm/a.txt': '{}' }], [{ '.gm/a.txt': null }]], 'excluded', '.gm/a.txt'],
  ['one with the contents of another file', [[{ 'saves/slot.json': 'game' }]], 'excluded', 'saves/slot.json'],
  ['a contact in a message', [[{ 'a.txt': '1' }, 'thanks to robin@maker.dev']], 'personal', ''],
  ['a name in a message', [[{ 'a.txt': '1' }, 'for Robin Maker']], 'personal', ''],
  ['an author', [[{ 'a.txt': '1' }, 'work', '--author=Robin <robin@example.test>']], 'author', ''],
  ['a binary that no list knows', [[{ 'a.png': PNG }], [{ 'a.png': null }]], 'asset', 'a.png'],
  ['a drawing that no list knows', [[{ 'a.svg': '<svg/>' }], [{ 'a.svg': null }]], 'asset', 'a.svg'],
  ['a model that no list knows', [[{ 'm/a.gltf': '{}' }], [{ 'm/a.gltf': null }]], 'asset', 'm/a.gltf'],
  [
    'the parts of a picture that no list knows',
    [[{ 'a.json': '{ }', 'a.png': PNG, 'assets.lock.json': LISTED }], [{ 'a.json': null }]],
    'asset',
    'a.json',
  ],
  [
    'an older version of a file that a list names',
    [[{ 'b.csv': 'old' }], [{ 'b.csv': 'new', 'assets.lock.json': lock({ id: 'b', path: 'b.csv' }) }]],
    'asset',
    'b.csv',
  ],
  [
    'a binary that only the list of another commit allows',
    [
      [{ 'a.png': PNG }],
      [
        {
          'a.png': null,
          'assets.lock.json': LISTED,
        },
      ],
    ],
    'asset',
    'a.png',
  ],
];
it.each(TIGHT)('starts anew after %s', async (_name, commits, what, path) => {
  const { commit, copy } = world();
  commit({ 'main.txt': 'game' });
  const shas = commits.map((each) => commit(...each));
  const without = commits.flatMap(([files]) => Object.keys(files)).filter((each) => each === 'saves/slot.json');
  const { sha, pastLeft } = await copy(commit({ 'b.txt': 'end' }), { without });
  expect(pastLeft).toEqual({ why: 'found', found: [{ path, commit: shas[0], sha256: expect.any(String), what }] });
  expect(fork('rev-list', '--count', '--all')).toBe('1');
  expect(fork('log', '-1', '--format=%an%cn', sha)).toBe('studiostudio');
  expect(fork('ls-tree', '-r', '--name-only', sha)).not.toMatch(/saves|\.gm/u);
});

it('keeps the history with a binary that its list allows, and with a merge that GitHub made for the studio', async () => {
  const { commit, copy } = world();
  commit({ 'a.png': PNG, 'assets.lock.json': LISTED });
  commit({ 'a.png': null });
  git(
    join(root, 'work'),
    '-c',
    'committer.name=GitHub',
    '-c',
    'committer.email=noreply@github.com',
    'commit',
    '-q',
    '--amend',
    '--no-edit',
  );
  const released = commit({ 'b.txt': 'end' });
  expect(await copy(released)).toEqual({ sha: released, pastLeft: undefined });
});

it('finds a key in the message of a commit', async () => {
  const { commit, copy } = world();
  const old = commit({ 'a.txt': '1' }, `use ${token}`);
  const { pastLeft } = await copy(commit({ 'a.txt': '2' }));
  expect(pastLeft).toEqual({ why: 'found', found: [{ path: '', commit: old, sha256: '', what: 'key' }] });
});

it('leaves a private history where another account could read it, and where nothing can be checked', async () => {
  const { commit, copy, options } = world();
  commit({ 'a.txt': '1' });
  const released = commit({ 'a.txt': '2' });
  expect(await copy(released, { owner: 'elsewhere' })).toMatchObject({ pastLeft: { why: 'readers', found: [] } });
  expect(fork('rev-list', '--count', '--all')).toBe('1');
  options.blocklist = async () => null;
  expect(await copy(released)).toMatchObject({ pastLeft: { why: 'unchecked' } });
});

it('reads files that are larger than one piece of git’s answer', async () => {
  const { commit, copy } = world();
  const large = 'word \n'.repeat(400_000);
  const old = commit({ 'a.lua': large, 'b.lua': '', 'c.lua': `${large}${street}`, 'd.lua': 'x' });
  const { pastLeft } = await copy(commit({ 'a.lua': '1', 'c.lua': '1', 'd.lua': '1' }));
  expect(pastLeft?.found).toEqual([
    { path: 'c.lua', commit: old, sha256: sha256(`${large}${street}`), what: 'personal' },
  ]);
});

describe('a file that somebody has looked at', () => {
  const file = `${street}\n${random}`;
  const reviewed = (options: ReturnType<typeof world>['options'], path: string, content: string) => {
    options.reviewed = (gameId) => (gameId === 'g_original' ? [{ path, sha256: sha256(content) }] : []);
  };

  it('comes along with the history', async () => {
    const { commit, copy, options } = world();
    commit({ 'lib/a.ts': file });
    const released = commit({ 'lib/a.ts': '' });
    reviewed(options, 'lib/a.ts', file);
    expect(await copy(released)).toEqual({ sha: released, pastLeft: undefined });
  });

  it('says nothing about other bytes, another file or another game', async () => {
    const { commit, copy, options } = world();
    commit({ 'lib/a.ts': file });
    const old = commit({ 'lib/a.ts': `${file} ` });
    const released = commit({ 'lib/a.ts': '' });
    reviewed(options, 'lib/a.ts', file);
    const { pastLeft } = await copy(released);
    expect(new Set(pastLeft?.found.map((each) => each.commit))).toEqual(new Set([old]));
    reviewed(options, 'lib/b.ts', file);
    expect((await copy(released)).pastLeft?.why).toBe('found');
    options.reviewed = (gameId) => (gameId === 'g_other' ? [{ path: 'lib/a.ts', sha256: sha256(file) }] : []);
    expect((await copy(released)).pastLeft?.why).toBe('found');
  });

  it('still counts when it holds a key or is a blocked file', async () => {
    const { commit, copy, options } = world();
    const old = commit({ 'lib/a.ts': `${file}\n${token}`, 'a.png': BLOCKED });
    const released = commit({ 'lib/a.ts': '', 'a.png': null });
    options.reviewed = () => [
      { path: 'lib/a.ts', sha256: sha256(`${file}\n${token}`) },
      { path: 'a.png', sha256: sha256(BLOCKED) },
    ];
    const { pastLeft } = await copy(released);
    expect(pastLeft?.found.map(({ path, commit: at, what }) => [path, at, what]).sort()).toEqual([
      ['a.png', old, 'asset'],
      ['lib/a.ts', old, 'key'],
    ]);
  });
});

const BOT = { name: 'maker-studio[bot]', email: 'maker-studio[bot]@users.noreply.github.com' };
it.each([
  ['maker-studio[bot]', '123+maker-studio[bot]@users.noreply.github.com', true],
  ['maker-studio[bot]', 'maker-studio[bot]@users.noreply.github.com', true],
  ['maker-studio[bot]', '12a+maker-studio[bot]@users.noreply.github.com', false],
  ['maker-studio[bot]', '123+other-studio[bot]@users.noreply.github.com', false],
  ['maker-studio[bot]', '123+maker-studio@users.noreply.github.com', false],
  ['maker-studio[bot]', '123+maker-studio[bot]@users.noreply.github.com.example.test', false],
  ['robin', '123+maker-studio[bot]@users.noreply.github.com', false],
  ['robin', '123+robin@users.noreply.github.com', false],
])('knows the studio in a commit that GitHub wrote: %s %s', async (name, email, known) => {
  const { commit, options } = world();
  commit({ 'main.txt': 'game' });
  const by = ['-c', `user.name=${name}`, '-c', `user.email=${email}`];
  git(join(root, 'work'), ...by, 'commit', '-q', '--amend', '--reset-author', '--no-edit');
  git(join(root, 'work'), 'push', '-qf', 'origin', 'HEAD:refs/heads/main');
  const sha = git(join(root, 'work'), 'rev-parse', 'HEAD');
  const from = { owner: 'studio', name: 'original', visibility: 'private' as const, gameId: 'g_original', sha };
  const alone = { without: [], message: 'fork', identity: BOT };
  const { pastLeft } = await historyCopier(options)(from, { owner: 'studio', name: 'fork' }, alone);
  expect(pastLeft?.found.map(({ what }) => what)).toEqual(known ? undefined : ['author']);
});

it('brings a public game of someone else without showing a credential to its repository', async () => {
  const { commit, options, owners } = world();
  const [first, newest] = ['one', 'two'].map((title) => commit({ 'title.txt': title }));
  const from = { owner: 'someone', name: 'original', sha: newest! };
  const copy = upstreamCopier(options);
  await copy(from, { owner: 'studio', name: 'fork' });
  await copy(from, { owner: 'studio', name: 'fork' });
  expect(fork('for-each-ref', '--format=%(refname) %(objectname)')).toBe(`refs/ogm/forked-from ${newest}`);
  expect(fork('rev-list', newest!).split('\n')).toEqual([newest, first]);
  expect(owners).toEqual(['studio', 'studio']);
  expect(readdirSync(root).filter((name) => name.startsWith('tmp-'))).toEqual([]);

  const closed = createServer((_request, response) => response.writeHead(403).end()).listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const address = `http://127.0.0.1:${(closed.address() as AddressInfo).port}/fork.git`;
  const url = ({ name }: { name: string }) => (name === 'fork' ? address : join(root, `${name}.git`));
  const refused = upstreamCopier({ ...options, url })(from, { owner: 'studio', name: 'fork' });
  await expect(refused).rejects.toThrow(CopyRefusedError);
  closed.close();
  const workflow = 'refusing to allow a GitHub App to create or update workflow `a.yml` without `workflows` permission';
  expect(refusesTheApp(` ! [remote rejected] a -> b (${workflow})`)).toBe(true);
  expect(refusesTheApp('The requested URL returned error: 500')).toBe(false);
});

it('copies one public repository at a time, and goes on after one that failed', async () => {
  const { commit, options } = world();
  const sha = commit({ 'title.txt': 'one' });
  const besides: number[] = [];
  const temporary = () => {
    besides.push(readdirSync(root).filter((name) => name.startsWith('tmp-')).length);
    return options.temporary();
  };
  const copy = upstreamCopier({ ...options, temporary });
  const to = { owner: 'studio', name: 'fork' };
  const made = await Promise.allSettled([
    copy({ owner: 'someone', name: 'missing', sha }, to),
    copy({ owner: 'someone', name: 'original', sha }, to),
    copy({ owner: 'someone', name: 'original', sha }, to),
  ]);
  expect(made.map(({ status }) => status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
  expect(besides).toEqual([0, 0, 0]);
});

it('stops a copy whose folder grows over the limit, also while it is still coming in', async () => {
  const { commit, options } = world();
  const sha = commit({ 'title.txt': 'one' });
  const to = { owner: 'studio', name: 'fork' };
  const from = { owner: 'someone', name: 'original', sha };
  await expect(upstreamCopier({ ...options, maxBytes: 1 })(from, to)).rejects.toThrow(CopyTooLargeError);
  expect(fork('for-each-ref')).toBe('');

  /* A server that never answers: only the watch on the folder can end this fetch. */
  const silent = createServer(() => {}).listen(0, '127.0.0.1');
  await once(silent, 'listening');
  const url = () => `http://127.0.0.1:${(silent.address() as AddressInfo).port}/original.git`;
  try {
    await expect(upstreamCopier({ ...options, url, maxBytes: 1 })(from, to)).rejects.toThrow(CopyTooLargeError);
  } finally {
    silent.closeAllConnections();
    silent.close();
  }
  expect(readdirSync(root).filter((name) => name.startsWith('tmp-'))).toEqual([]);
});
