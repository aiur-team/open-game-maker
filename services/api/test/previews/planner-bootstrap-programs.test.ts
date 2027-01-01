import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { namePrograms } from '../../../../ops/test/purge-programs.js';
import { bootstrapPlanner } from '../../../../scripts/preview/planner-bootstrap.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';

it('checks out the checkpoint without starting a program that the workspace names', async () => {
  const root = testTempDir('planner-programs-');
  const [remote, workspace] = [join(root, 'remote'), join(root, 'workspace')];
  const git = (at: string, ...args: string[]) =>
    execFileSync('git', ['-C', at, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git(root, 'init', '--quiet', '-b', 'main', remote);
  const commit = (text: string) => {
    writeFileSync(join(remote, 'note.txt'), text);
    git(remote, 'add', '--all');
    git(remote, 'commit', '--quiet', '-m', text);
    return git(remote, 'rev-parse', 'HEAD');
  };
  commit('base');
  git(root, 'clone', '--quiet', remote, workspace);
  git(workspace, 'checkout', '--quiet', '-b', 'aiur/13');
  git(remote, 'checkout', '--quiet', '-b', 'ogm/checkpoint');
  const sha = commit('checkpoint');
  const preview = join(workspace, '.gm/preview');
  mkdirSync(preview, { recursive: true });
  mkdirSync(join(workspace, '.gm/context'));
  const ran = namePrograms(workspace, join(root, 'programs'));

  const done = bootstrapPlanner(workspace, '13', 'castle', 'token');
  const request = readdirSync(preview).find((name) => name.endsWith('.json'))!;
  const result = { plannerChild: true, base: { branch: 'ogm/checkpoint', sha }, answers: [] };
  writeFileSync(join(preview, request.replace('.json', '.response')), JSON.stringify({ state: 'done', result }));
  await done;

  expect(ran()).toEqual([]);
  expect(readFileSync(join(workspace, 'note.txt'), 'utf8')).toBe('checkpoint');
  expect(readFileSync(join(workspace, '.git/HEAD'), 'utf8')).toBe('ref: refs/heads/aiur/13\n');
  expect(git(workspace, 'rev-parse', 'HEAD')).toBe(sha);
  expect(git(workspace, 'diff-index', '--cached', 'HEAD')).toBe('');
  expect(existsSync(join(workspace, '.gm/context/planner-answers.json'))).toBe(true);
});
