import type { CommitOp } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { executeOperation } from '../src/ops/registry.js';
import { verifiedRepositoryResolver } from '../src/repo-visibility.js';
import { changeFixture } from './change-fixture.js';
import { contextWith, fakeRequest } from './helpers.js';

type SaveVersion = Extract<CommitOp, { kind: 'save_version' }>;
const BRANCH = 'branch/b_01KDTRY';
const design = (gravity: number) => ({ schemaVersion: 1, globals: { gravity }, entities: {} });
const text = (gravity: number) => `${JSON.stringify(design(gravity), null, 2)}\n`;

function world(gameId: 'g_lantern' | 'g_harbour' = 'g_lantern') {
  const fixture = changeFixture();
  const repo = gameId === 'g_lantern' ? fixture.shared : fixture.own;
  const file = `${gameId === 'g_lantern' ? 'games/lantern/' : ''}design/design.json`;
  const from = repo.commit({ [file]: text(9) });
  const save = async (gravity: number, more: Partial<SaveVersion> = {}) =>
    fixture.run({
      ...{ kind: 'save_version', gameId, branch: BRANCH, from, design: JSON.stringify(design(gravity)) },
      ...more,
    });
  /** The commit of a save that has to work. */
  const saved = async (...args: Parameters<typeof save>) => {
    const result = await save(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const parents = (sha: string) => repo.git(['log', '-1', '--format=%P', sha]).split(' ');
  const branches = () => repo.git(['for-each-ref', '--format=%(refname:short)', 'refs/heads']).split('\n');
  /** What somebody does with their own git. */
  const push = (ref: string, files: Record<string, string>) => {
    repo.git(['checkout', '-q', ref]);
    const sha = repo.commit(files);
    repo.git(['checkout', '-q', 'main']);
    return sha;
  };
  return { ...fixture, repo, file, from, save, saved, parents, branches, push };
}

it.each(['g_lantern', 'g_harbour'] as const)('gives a changed version of %s one branch, beside main', async (game) => {
  const { repo, file, from, saved, parents, branches } = world(game);
  expect(await saved(9)).toBe(from);
  expect(branches()).toEqual(['main']);

  const first = await saved(4);
  const second = await saved(5, { head: first });
  expect(branches()).toEqual([BRANCH, 'main']);
  expect(repo.branch(BRANCH)).toBe(second);
  expect([parents(first), parents(second)]).toEqual([[from], [first]]);
  expect(repo.text(BRANCH, file)).toBe(text(5));
  expect(await saved(5, { head: second })).toBe(second);
  expect([repo.branch('main'), repo.text('main', file)]).toEqual([from, text(9)]);
});

it('never writes over what somebody else pushed to it', async () => {
  const { repo, file, save, saved, push } = world();
  const first = await saved(4);
  const theirs = push(BRANCH, { [file]: text(7) });
  expect(await save(5, { head: first })).toMatchObject({ ok: false, outside: true });
  expect(repo.branch(BRANCH)).toBe(theirs);

  /* Also when they took the name first, or put the branch back. */
  repo.git(['branch', 'branch/b_theirs', theirs]);
  expect(await save(5, { branch: 'branch/b_theirs' })).toMatchObject({ outside: true });
  repo.git(['update-ref', `refs/heads/${BRANCH}`, first]);
  const again = await saved(5, { head: first });
  expect(repo.branch(BRANCH)).toBe(again);
});

it('goes on from a commit of its own whose answer got lost', async () => {
  const { repo, saved, parents } = world();
  const first = await saved(4);
  const lost = await saved(5, { head: first });
  expect(parents(await saved(6, { head: first }))).toEqual([lost]);
  expect(repo.git(['rev-list', '--count', `main..${BRANCH}`])).toBe('3');
});

it('takes in the build that the version moved to, and the versions merged into it', async () => {
  const { repo, file, saved, parents, push } = world();
  const first = await saved(4);
  const other = await saved(8, { branch: 'branch/b_other' });
  const newer = push('main', { 'games/lantern/src/main.js': 'two\n' });
  const next = await saved(4, { head: first, from: newer, merged: [other] });
  expect(parents(next)).toEqual([first, newer, other]);
  expect([repo.text(next, file), repo.text(next, 'games/lantern/src/main.js')]).toEqual([text(4), 'two\n']);
});

it('names a merged version as a parent on main, once, and takes only its design', async () => {
  const { repo, from, file, run, saved, parents } = world();
  const version = await saved(4);
  const fold = (base: string, gravity: number) =>
    run({
      ...{ kind: 'fold_design', gameId: 'g_lantern', base, merged: [version, 'e'.repeat(40)] },
      files: [{ path: 'design/design.json', content: JSON.stringify(design(gravity)) }],
    });
  const merged = await fold(from, 6);
  expect(merged).toMatchObject({ ok: true, sha: repo.branch('main') });
  expect(parents('main')).toEqual([from, version]);
  expect(repo.text('main', file)).toBe(text(6));
  expect(repo.git(['branch', '--merged', 'main', '--format=%(refname:short)']).split('\n')).toContain(BRANCH);

  const before = repo.branch('main');
  await fold(before, 7);
  expect(parents('main')).toEqual([before]);
});

it('writes to no branch but a version’s, and nothing the boundary refuses', async () => {
  const { from, save, branches } = world();
  const { CommitOp: schema } = await import('@ogm/contracts');
  for (const branch of ['main', 'aiur/12', 'branch/../main', 'branch/a/b', 'refs/heads/branch/b_1'])
    expect(
      schema.safeParse({ kind: 'save_version', gameId: 'g_lantern', branch, from, design: '{}' }).success,
      branch,
    ).toBe(false);
  const mail = { schemaVersion: 1, globals: { note: 'write to someone@somewhere.org' }, entities: {} };
  expect(await save(1, { design: JSON.stringify(mail) })).toMatchObject({ verdict: { reasons: [{ code: 'pii' }] } });
  expect(branches()).toEqual(['main']);
});

it('makes no branch for a version in a repository that everyone can read', async () => {
  const { save, branches, games } = world();
  games.g_lantern = { ...games.g_lantern!, visibility: 'public' };
  expect(await save(4, { unreleased: true })).toMatchObject({
    ok: false,
    verdict: { reasons: [{ code: 'denylist' }] },
  });
  expect(branches()).toEqual(['main']);
  expect(await save(4)).toMatchObject({ ok: true });
});

it.each([
  ['public', { private: false }],
  ['unclear', {}],
])('stops the next save when GitHub’s answer turns %s between two', async (_label, next) => {
  const { context, repo, from } = world();
  let answer: object = { private: true };
  const { app } = contextWith(fakeRequest(() => answer).request);
  const save = (gravity: number, head?: string) =>
    executeOperation(
      {
        ...{ kind: 'save_version', gameId: 'g_lantern', branch: BRANCH, from, head, unreleased: true },
        design: JSON.stringify(design(gravity)),
      },
      { ...context, repos: verifiedRepositoryResolver(context.repos, app) },
    );
  const first = await save(4);
  expect(first).toMatchObject({ ok: true });
  answer = next;
  expect(await save(5, repo.branch(BRANCH))).toMatchObject({
    ok: false,
    verdict: { reasons: [{ detail: expect.stringContaining('everyone can read this repository') }] },
  });
  expect(first).toMatchObject({ sha: repo.branch(BRANCH) });
});
