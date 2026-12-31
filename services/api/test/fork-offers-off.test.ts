import type { MergePlan } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { createBranch } from '../src/branches/service.js';
import { acquireLease } from '../src/design/lease.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { offersAsCommits, turnedOn } from '../src/forks/offer-switch.js';
import { asUser } from './helpers.js';
import { ownRepositories } from './own-repositories.js';
import { ids } from './release-fixtures.js';

/* Offers as commits stay off until an instance turns them on (#4912): then a copy offers design changes only, as before. */
it('is off by itself and for every value but the agreed one', () => {
  expect(offersAsCommits.on).toBe(false);
  expect([undefined, '', '0', '1', 'false', 'on', 'yes', 'TRUE', ' true', 'true '].filter(turnedOn)).toEqual([]);
  expect(turnedOn('true')).toBe(true);
});

it('answers as before while it is off, and asks nothing of a repository for an offer', async () => {
  const world = await ownRepositories();
  offersAsCommits.on = false;
  const { deps, app, forkId, commit, operations, offer, offerable, decide } = world;
  const before = operations.length;
  const post = async (branch: string, path: string, body: object = {}): Promise<unknown> => {
    const response = await app.request(`/api/v1/games/${ids.game}/branches/${branch}/merges${path}`, {
      ...{ method: 'POST', body: JSON.stringify(body) },
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    });
    return response.json();
  };
  const lease = (branchId: string) => ({
    sessionId: 's',
    token: acquireLease(deps.sqlite, { gameId: ids.game, branchId, userId: ids.user, sessionId: 's' }).token,
  });
  const id = expect.any(String);
  expect(await offerable()).toEqual({
    versions: [{ id, name: 'main', fromRev: 1, blocked: null }],
    becomesPublic: false,
    listed: false,
  });
  const shown = {
    ...{ id, title: 'Lighter gravity', from: { id: forkId, title: 'Spooky night' }, creatorName: 'Player' },
    ...{ status: 'offered', leftOut: { changes: [], checked: false }, features: [], estimateSummary: null },
    ...{ baseReleaseId: 'rel_source', baseVersion: '1.0.0' },
  };
  const sent = (await (await offer()).json()) as { id: string };
  expect(sent).toEqual(shown);
  const taken = (await (await decide(sent.id, 'take')).json()) as { plan: MergePlan };
  const change = { path: '/globals/world.gravity', before: null, txId: id };
  const [ours, theirs] = [
    { ...change, after: 4 },
    { ...change, after: 9.8 },
  ];
  expect(taken).toEqual({
    offer: { ...shown, status: 'taken' },
    plan: {
      ...{ id, gameId: ids.game, sourceBranchId: id, sourceGameId: forkId, sourceHeadRev: 1, sourceBuildId: id },
      ...{ targetBranchId: id, baseRev: 0, auto: [], code: 'clean', status: 'resolving' },
      conflicts: [{ id, path: '/globals/world.gravity', kind: 'both_changed', ours, theirs }],
    },
  });
  const { plan } = taken;
  const version = plan.targetBranchId;
  await post(version, `/${plan.id}/conflicts/${plan.conflicts[0]!.id}`, { resolution: 'ours' });
  await post(version, `/${plan.id}/preview`);
  expect(await post(version, `/${plan.id}/land`, lease(version))).toEqual({ rev: 1 });
  const merge = (await post('main', '', { sourceBranchId: version })) as MergePlan;
  expect(merge).toEqual({
    ...{ id, gameId: ids.game, sourceBranchId: version, sourceHeadRev: 1, targetBranchId: ids.main, baseRev: 0 },
    ...{ auto: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 4 }], conflicts: [] },
    ...{ code: 'clean', status: 'planned' },
  });
  await post('main', `/${merge.id}/preview`);
  expect(await post('main', `/${merge.id}/land`, lease(ids.main))).toEqual({ rev: 1 });
  await offerLander(deps, { commit: { execute: commit } })();
  expect(await post('main', `/${merge.id}/rollback`, lease(ids.main))).toEqual({ rev: 2 });
  /* It asked which assets the copy chose before too, for what an offer leaves out. */
  expect(operations.slice(before).map(({ kind }) => kind)).toEqual(['update_asset_allowlist']);
});

it('refuses a merge whose version changed since it was planned, and lands it when it is started again', async () => {
  const world = await ownRepositories();
  offersAsCommits.on = false;
  const { deps, app } = world;
  const version = createBranch(deps.sqlite, { gameId: ids.game, name: 'forest', userId: ids.user });
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, version.id);
  const change = (value: number, baseRev: number) =>
    appendTransaction(deps.sqlite, {
      ...{ gameId: ids.game, branchId: version.id, baseRev, leaseToken: 0, actor: ids.user, kind: 'system' as const },
      ...{ label: 'x', baseBuildId: ids.build, commands: [], inverse: [] },
      patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
    });
  const post = async (path: string, body: object = {}) => {
    const response = await app.request(`/api/v1/games/${ids.game}/branches/main/merges${path}`, {
      ...{ method: 'POST', body: JSON.stringify(body) },
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    });
    return { status: response.status, body: (await response.json()) as MergePlan };
  };
  const land = async (id: string) => {
    await post(`/${id}/preview`);
    const lease = { gameId: ids.game, branchId: ids.main, userId: ids.user, sessionId: 's' };
    return post(`/${id}/land`, { sessionId: 's', token: acquireLease(deps.sqlite, lease).token });
  };
  change(4, 0);
  const { body: early } = await post('', { sourceBranchId: version.id });
  change(5, 1);
  expect(await land(early.id)).toEqual({ status: 409, body: { error: 'source_moved' } });
  expect(resolveBranch(deps.sqlite, ids.game, 'main').headRev).toBe(0);
  const { body: again } = await post('', { sourceBranchId: version.id });
  expect(again.auto).toEqual([{ op: 'replace', path: ['globals', 'world.gravity'], value: 5 }]);
  expect(await land(again.id)).toEqual({ status: 200, body: { rev: 1 } });
});
