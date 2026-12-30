import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { createCommitApp } from '../src/server.js';
import { studioCheckouts } from '../src/studio-checkout.js';
import { changeFixture } from './change-fixture.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'studio-checkout-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    encoding: 'utf8',
  }).trim();

function world() {
  const remote = join(root, 'copy.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  const work = join(root, 'work');
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  const push = (title: string) => {
    writeFileSync(join(work, 'title.txt'), title);
    git(work, 'add', '--all');
    git(work, 'commit', '-qm', title);
    git(work, 'push', '-q', remote, 'main');
    return git(work, 'rev-parse', 'HEAD');
  };
  const checkouts = studioCheckouts({
    dataDirectory: join(root, 'data'),
    token: async () => 'secret-token',
    url: ({ name }) => join(root, `${name}.git`),
  });
  return { work, push, checkouts };
}
const place = { owner: 'studio', name: 'copy' };

it('keeps the main of a game checked out, with the commits its builds were made from', async () => {
  const { push, checkouts } = world();
  const first = push('one');
  const { path, commit } = await checkouts('g_copy', place);
  expect(commit).toBe(first);
  expect(readFileSync(join(path, 'title.txt'), 'utf8')).toBe('one');
  const second = push('two');
  const again = await Promise.all([checkouts('g_copy', place), checkouts('g_copy', place)]);
  expect(again).toEqual([
    { path, commit: second },
    { path, commit: second },
  ]);
  expect(readFileSync(join(path, 'title.txt'), 'utf8')).toBe('two');
  expect(git(path, 'show', `${first}:title.txt`)).toBe('one');
  expect(readFileSync(join(path, '.git', 'config'), 'utf8')).not.toContain('secret-token');
});

it('has the commits of the versions too, and leaves them out of the files', async () => {
  const { work, push, checkouts } = world();
  push('one');
  git(work, 'checkout', '-qb', 'branch/b_1');
  writeFileSync(join(work, 'title.txt'), 'a version');
  git(work, 'commit', '-qam', 'version');
  git(work, 'push', '-q', join(root, 'copy.git'), 'branch/b_1');
  const { path } = await checkouts('g_copy', place);
  expect(readFileSync(join(path, 'title.txt'), 'utf8')).toBe('one');
  expect(git(path, 'show', `${git(work, 'rev-parse', 'HEAD')}:title.txt`)).toBe('a version');
});

it('runs nothing of the game and follows no link out of it', async () => {
  const { work, push, checkouts } = world();
  symlinkSync('/etc/hostname', join(work, 'link'));
  push('one');
  const { path } = await checkouts('g_copy', place);
  expect(lstatSync(join(path, 'link')).isSymbolicLink()).toBe(false);
});

it('leaves no half checkout behind, and takes no other folder', async () => {
  const { push, checkouts } = world();
  await expect(checkouts('g_copy', place)).rejects.toThrow('git fetch failed');
  expect(existsSync(join(root, 'data', 'commit', 'checkouts', 'g_copy'))).toBe(false);
  push('one');
  await expect(checkouts('g_copy', place)).resolves.toBeDefined();
  await expect(checkouts('../g_copy', place)).rejects.toThrow('invalid game ID');
});

it('is for the API on this host, and only for a game in a repository of its own', async () => {
  const { repos, ...operations } = changeFixture().context;
  const token = 't'.repeat(32);
  const checkouts = async (gameId: string) => ({ path: `/checkouts/${gameId}`, commit: 'c' });
  const app = createCommitApp({
    ...{ serviceToken: token, operations: { ...operations, checkouts }, repos, audit: { append: async () => {} } },
    remoteAddress: () => '127.0.0.1',
  });
  const read = (gameId: string, bearer = token) =>
    app.request(`/internal/games/${gameId}/checkout`, { headers: { authorization: `Bearer ${bearer}` } });
  expect((await read('g_harbour', 'wrong')).status).toBe(401);
  expect((await read('g_lantern')).status).toBe(404);
  expect(await (await read('g_harbour')).json()).toEqual({ path: '/checkouts/g_harbour', commit: 'c' });
});
