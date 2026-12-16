import { expect, it } from 'vitest';

import { ensureForkStage, promoteForkStage } from '../src/ops/fork-stage.js';
import { executeOperation } from '../src/ops/registry.js';
import { contextWith, fakeRequest } from './helpers.js';

const base = 'b'.repeat(40);
const head = 'a'.repeat(40);
const tested = 'd'.repeat(40);
const branch = 'branch/b_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const repository = { owner: 'alice', name: 'instance', path: 'games/castle-game' };

it('keeps staging unavailable until its repository and offer are authorized', async () => {
  const { request, calls } = fakeRequest(() => {
    throw new Error('must not read GitHub');
  });
  const operation = { kind: 'ensure_fork_stage' as const, gameId: 'game-1', branch, baseSha: base, repository };
  await expect(executeOperation(operation, contextWith(request))).resolves.toMatchObject({ ok: false });
  expect(calls).toEqual([]);
});

it('refuses to promote when the exact offer has not been authorized', async () => {
  const { request, calls } = fakeRequest(() => {
    throw new Error('must not read GitHub');
  });
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: head,
    repository,
  };
  await expect(promoteForkStage(operation, contextWith(request))).resolves.toMatchObject({ ok: false });
  expect(calls).toEqual([]);
});

it('never creates a staging ref in a GitHub repository', async () => {
  const { request, calls } = fakeRequest(() => {
    throw new Error('staging must stay on the builder');
  });
  const operation = { kind: 'ensure_fork_stage' as const, gameId: 'game-1', branch, baseSha: base, repository };
  await expect(ensureForkStage(operation, contextWith(request))).resolves.toMatchObject({ ok: false });
  expect(calls).toEqual([]);
});

it('promotes a checked staging head once and recognizes a retry', async () => {
  let main = base;
  let stage = head;
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route.includes('/git/commits/')) return { tree: { sha: 'f'.repeat(40) } };
    if (route.startsWith('GET') && parameters.ref === 'heads/main') return { object: { sha: main } };
    if (route.startsWith('GET') && parameters.ref === `heads/${branch}`) return { object: { sha: stage } };
    if (route.startsWith('PATCH')) {
      main = String(parameters.sha);
      return {};
    }
    throw new Error(`unexpected ${route}`);
  });
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: tested,
    repository,
  };
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toEqual({ ok: true, sha: head });
  stage = 'c'.repeat(40);
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toEqual({ ok: true, sha: head });
  expect(calls.filter(({ route }) => route.startsWith('PATCH'))).toHaveLength(1);
  expect(calls.find(({ route }) => route.startsWith('PATCH'))?.parameters).toMatchObject({
    ref: 'heads/main',
    sha: head,
    force: false,
  });
});

it('refuses a changed stage or changed repository before updating main', async () => {
  const { request, calls } = fakeRequest(({ parameters }) => ({
    object: { sha: parameters.ref === 'heads/main' ? base : 'c'.repeat(40) },
  }));
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: head,
    repository,
  };
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toMatchObject({ ok: false });
  await expect(
    promoteForkStage(
      { ...operation, repository: { ...repository, path: 'games/other' } },
      contextWith(request, { authorizeForkPromotion: async () => true }),
    ),
  ).resolves.toMatchObject({ ok: false });
  expect(calls.some(({ route }) => route.startsWith('PATCH'))).toBe(false);
});

it('refuses a staged commit whose tree differs from the tested build', async () => {
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route.includes('/git/commits/'))
      return { tree: { sha: parameters.commit_sha === tested ? '1'.repeat(40) : '2'.repeat(40) } };
    if (parameters.ref === 'heads/main') return { object: { sha: base } };
    if (parameters.ref === `heads/${branch}`) return { object: { sha: head } };
    if (route.startsWith('PATCH')) return {};
    throw new Error(`unexpected ${route}`);
  });
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: tested,
    repository,
  };
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toMatchObject({ ok: false });
  expect(calls.some(({ route }) => route.startsWith('PATCH'))).toBe(false);
});

it('recognizes a prior promotion when only another game has advanced main', async () => {
  const { request, calls } = fakeRequest(({ route, parameters }) => {
    if (route.includes('/compare/')) return { status: 'ahead', files: [{ filename: 'games/other/main.ts' }] };
    if (parameters.ref === 'heads/main') return { object: { sha: 'c'.repeat(40) } };
    if (parameters.ref === `heads/${branch}`) return { object: { sha: head } };
    throw new Error(`unexpected ${route}`);
  });
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: head,
    repository,
  };
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toEqual({ ok: true, sha: head });
  expect(calls.some(({ route }) => route.startsWith('PATCH'))).toBe(false);
});

it('does not recognize a prior promotion when the same game changed afterward', async () => {
  const { request } = fakeRequest(({ route, parameters }) => {
    if (route.includes('/compare/')) return { status: 'ahead', files: [{ filename: 'games/castle-game/main.ts' }] };
    if (parameters.ref === 'heads/main') return { object: { sha: 'c'.repeat(40) } };
    if (parameters.ref === `heads/${branch}`) return { object: { sha: head } };
    throw new Error(`unexpected ${route}`);
  });
  const operation = {
    kind: 'promote_fork_stage' as const,
    gameId: 'game-1',
    offerId: 'offer-1',
    branch,
    baseSha: base,
    stageSha: head,
    testedSha: head,
    repository,
  };
  await expect(
    promoteForkStage(operation, contextWith(request, { authorizeForkPromotion: async () => true })),
  ).resolves.toMatchObject({ ok: false });
});
