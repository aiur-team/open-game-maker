import { strict as assert } from 'node:assert';
import { statSync } from 'node:fs';
import { test } from 'vitest';
import { checkFacts, checkPr, checkReady, checkMerged } from '../../../ops/executor/standalone-evidence.mjs';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const merge = 'c'.repeat(40);
const tree = 'd'.repeat(40);

test('the scope helper can re-execute the standalone publisher', () => {
  assert.ok(statSync(new URL('../../../ops/executor/standalone-publish.sh', import.meta.url)).mode & 0o111);
});
const target = { slug: 'lantern', repo: 'example/lantern', checkout: '/fixture/checkout', port: 4210, pr: 12 };
const facts = {
  publishBindingVersion: 1,
  slug: 'lantern',
  gameId: 'g_lantern',
  listed: true,
  releaseState: 'released',
  publishedReleaseId: 'rel_old',
  servingBuildId: 'build_old',
  repoPath: '',
  checkout: target.checkout,
  daemonPort: 4210,
  repo: { owner: 'Example', name: 'Lantern' },
};
const pr = {
  number: 12,
  state: 'OPEN',
  isDraft: false,
  baseRefName: 'main',
  baseRefOid: base,
  headRefOid: head,
  isCrossRepository: false,
  headRepository: { name: 'lantern' },
  headRepositoryOwner: { login: 'example' },
};

test('only the registered root and exact repository, checkout and port enter CI', () => {
  assert.equal(checkFacts(target, facts, '/fixture/checkout', 'git@github.com:Example/Lantern.git'), 'g_lantern');
  for (const bad of [
    { repoPath: 'games/lantern' },
    { daemonPort: 4211 },
    { checkout: '/other' },
    { slug: 'other' },
    { repo: { owner: 'other', name: 'lantern' } },
  ]) {
    assert.throws(() =>
      checkFacts(
        target,
        { ...facts, ...bad },
        bad.checkout ?? '/fixture/checkout',
        'https://github.com/example/lantern.git',
      ),
    );
  }
  assert.throws(() => checkFacts(target, facts, '/fixture/checkout', 'https://github.com/other/lantern.git'));
  assert.throws(() =>
    checkFacts(target, { ...facts, listed: false }, '/fixture/checkout', 'git@github.com:Example/Lantern.git'),
  );
  assert.throws(() =>
    checkFacts(
      target,
      { ...facts, releaseState: 'coming_soon' },
      '/fixture/checkout',
      'git@github.com:Example/Lantern.git',
    ),
  );
  assert.equal(
    checkFacts(
      target,
      { ...facts, checkout: '/alias/checkout' },
      '/fixture/checkout',
      'ssh://git@github.com/Example/Lantern.git',
    ),
    'g_lantern',
  );
  assert.throws(() =>
    checkFacts(
      { ...target, slug: 'qa-lantern' },
      { ...facts, slug: 'qa-lantern' },
      '/fixture/checkout',
      'https://github.com/example/lantern.git',
    ),
  );
});

test('ready gate rejects changed head, base, draft, fork, or wrong PR', () => {
  checkPr(target, pr);
  checkReady(target, pr, { ...pr });
  for (const bad of [
    { headRefOid: merge },
    { baseRefOid: merge },
    { isDraft: true },
    { isCrossRepository: true },
    { number: 13 },
    { baseRefName: 'other' },
  ]) {
    assert.throws(() => checkReady(target, pr, { ...pr, ...bad }));
  }
});

test('publishes only the actual merged SHA whose tree was tested', () => {
  const receipt = { ...target, head, base, tree };
  const merged = { ...pr, state: 'MERGED', mergeCommit: { oid: merge } };
  const parents = [base, head];
  assert.equal(checkMerged(receipt, merged, tree, true, parents), merge);
  assert.throws(() => checkMerged(receipt, { ...merged, headRefOid: base }, tree, true, parents));
  assert.throws(() => checkMerged(receipt, merged, head, true, parents));
  assert.throws(() => checkMerged(receipt, merged, tree, false, parents));
  assert.throws(() => checkMerged(receipt, { ...merged, mergeCommit: null }, tree, true, parents));
});

test('rejects a merge with the same tree but a different tested base or head', () => {
  const receipt = { ...target, head, base, tree };
  const merged = { ...pr, state: 'MERGED', mergeCommit: { oid: merge } };
  assert.equal(checkMerged(receipt, merged, tree, true, [base, head]), merge);
  assert.throws(() => checkMerged(receipt, merged, tree, true, [merge, head]));
  assert.throws(() => checkMerged(receipt, merged, tree, true, [base, merge]));
  assert.throws(() => checkMerged(receipt, merged, tree, true, [base]));
});
