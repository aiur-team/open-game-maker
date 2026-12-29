import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { historyCopier } from '../src/copy-history.js';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copy-history-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    encoding: 'utf8',
  }).trim();

it('brings one commit with its whole history, under a name that starts no workflow', async () => {
  for (const name of ['original', 'fork']) execFileSync('git', ['init', '-q', '--bare', join(root, `${name}.git`)]);
  const work = join(root, 'work');
  execFileSync('git', ['clone', '-q', join(root, 'original.git'), work], { stdio: 'ignore' });
  const commit = (text: string) => {
    writeFileSync(join(work, 'title.txt'), text);
    git(work, 'add', '.');
    git(work, 'commit', '-qm', text);
    return git(work, 'rev-parse', 'HEAD');
  };
  const [first, released, later] = [commit('one'), commit('two'), commit('three')];
  git(work, 'push', '-q', 'origin', 'HEAD:refs/heads/main');

  const owners: string[] = [];
  const temporary = join(root, 'tmp');
  const copy = historyCopier({
    token: async (owner) => {
      owners.push(owner);
      return 'secret-token';
    },
    url: ({ name }) => join(root, `${name}.git`),
    temporary: () => mkdtempSync(`${temporary}-`),
  });
  const [from, to] = [
    { owner: 'studio', name: 'original', sha: released },
    { owner: 'studio', name: 'fork' },
  ];
  await copy(from, to);
  await copy(from, to);

  const fork = join(root, 'fork.git');
  expect(git(fork, 'for-each-ref', '--format=%(refname) %(objectname)')).toBe(`refs/ogm/forked-from ${released}`);
  expect(git(fork, 'rev-list', released).split('\n')).toEqual([released, first]);
  expect(() => git(fork, 'cat-file', '-e', later)).toThrow();
  expect(owners).toEqual(['studio', 'studio', 'studio', 'studio']);
  expect(readdirSync(root).filter((name) => name.startsWith('tmp-'))).toEqual([]);

  const failed = await copy({ ...from, sha: 'f'.repeat(40) }, to).catch((error: unknown) => String(error));
  expect(failed).toContain('git fetch failed');
  expect(failed).not.toContain('secret-token');
});
