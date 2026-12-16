import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import {
  UnsafeOfferDelta,
  assertOfferTargetSafe,
  offerSideDelta,
  offerTargetDelta,
} from '../src/branches/offer-delta.js';
import { appendBuildSwitch, appendTransaction, resolveBranch } from '../src/design/store.js';
import { forker, manifest, offeredWorld } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

const entityId = 'e_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const entity = {
  id: entityId,
  prefab: 'door',
  level: 'level_1',
  origin: 'creator',
  props: {
    x: 1,
    secret: 'private-before-offer',
    items: [{ x: 1, secret: 'private-before-offer' }],
    chunks: { c0: { a: { x: 1 }, b: { secret: 'private-before-offer' } } },
  },
};

it('chooses the same target comparison for different private source baselines', () => {
  const target = { schemaVersion: 1, globals: { x: 1 }, entities: {} };
  const change = { path: '/globals/x', before: 1, after: 2, txId: ids.tx1 };
  expect(offerTargetDelta(target, { [change.path]: change })).toEqual(
    offerTargetDelta(target, { [change.path]: { ...change, before: 4 } }),
  );
  expect(offerTargetDelta(target, { [change.path]: change })).toMatchObject({
    '/globals/x': { before: null, after: 1 },
  });
});

async function worldWithEntity(sourceEntity: unknown = entity) {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const build = context.deps.db.select().from(schema.builds).where(eq(schema.builds.id, branch.latestBuildId!)).get()!;
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Earlier private entity',
    baseBuildId: build.id,
    commands: [],
    patches: [{ op: 'add', path: ['entities', entityId], value: sourceEntity }],
    inverse: [{ op: 'remove', path: ['entities', entityId] }],
  });
  return { ...context, branch, build };
}

it('does not expose an unoffered entity when the target lacks it', async () => {
  const context = await worldWithEntity();
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Move door',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'replace', path: ['entities', entityId, 'props', 'x'], value: 2 }],
    inverse: [{ op: 'replace', path: ['entities', entityId, 'props', 'x'], value: 1 }],
  });
  const offer = (await (await context.offer({ fromRev: 3, toRev: 3 })).json()) as { id: string };
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(409);
  expect(JSON.stringify(await response.json())).not.toContain('private-before-offer');
  expect(context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all()).toHaveLength(
    1,
  );
});

it('offers an entity deletion without revealing the private source baseline', async () => {
  const context = await worldWithEntity();
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Remove door',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'remove', path: ['entities', entityId] }],
    inverse: [{ op: 'add', path: ['entities', entityId], value: entity }],
  });
  appendTransaction(context.deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Target door',
    baseBuildId: ids.build,
    commands: [],
    patches: [{ op: 'add', path: ['entities', entityId], value: { ...entity, props: { x: 1, secret: 'target' } } }],
    inverse: [{ op: 'remove', path: ['entities', entityId] }],
  });
  const offer = (await (await context.offer({ fromRev: 3, toRev: 3 })).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const result = (await taken.json()) as { plan: { id: string; targetBranchId: string } };
  expect(JSON.stringify(result)).not.toContain('private-before-offer');
  expect(result).toMatchObject({ plan: { conflicts: [{ path: `/entities/${entityId}`, ours: 'deleted' }] } });
  const path = `/api/v1/games/${ids.game}/branches/${result.plan.targetBranchId}/merges/${result.plan.id}`;
  const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
  expect(
    (
      await context.app.request(`${path}/resolve-all`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ resolution: 'ours' }),
      })
    ).status,
  ).toBe(200);
  const preview = await context.app.request(`${path}/preview`, { method: 'POST', headers });
  const body = (await preview.json()) as { doc: { entities: Record<string, unknown> } };
  expect(body.doc.entities).not.toHaveProperty(entityId);
});

it('refuses a broad entity edit without exposing the private baseline', async () => {
  const prior = { ...entity, props: { x: 1, secret: 'private-before-offer' } };
  const context = await worldWithEntity(prior);
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Move door',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'replace', path: ['entities', entityId], value: { ...prior, props: { ...prior.props, x: 2 } } }],
    inverse: [{ op: 'replace', path: ['entities', entityId], value: prior }],
  });
  appendTransaction(context.deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Move target door',
    baseBuildId: ids.build,
    commands: [],
    patches: [{ op: 'add', path: ['entities', entityId], value: { ...entity, props: { x: 3, secret: 'target' } } }],
    inverse: [{ op: 'remove', path: ['entities', entityId] }],
  });
  const offer = (await (await context.offer({ fromRev: 3, toRev: 3 })).json()) as { id: string };
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(409);
  const result = await response.json();
  expect(JSON.stringify(result)).not.toContain('private-before-offer');
});

it('offers a terrain cell without exposing the rest of its private chunk', async () => {
  const context = await worldWithEntity();
  const cellPath = ['entities', entityId, 'props', 'chunks', 'c0', 'a', 'x'];
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Edit terrain',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'replace', path: cellPath, value: 2 }],
    inverse: [{ op: 'replace', path: cellPath, value: 1 }],
  });
  const target = { ...entity, props: { chunks: { c0: { a: { x: 1 }, b: { secret: 'target' } } } } };
  appendTransaction(context.deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Target terrain',
    baseBuildId: ids.build,
    commands: [],
    patches: [{ op: 'add', path: ['entities', entityId], value: target }],
    inverse: [{ op: 'remove', path: ['entities', entityId] }],
  });
  const offer = (await (await context.offer({ fromRev: 3, toRev: 3 })).json()) as { id: string };
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(201);
  const result = await response.json();
  expect(JSON.stringify(result)).not.toContain('private-before-offer');
  expect(result).toMatchObject({ plan: { conflicts: [{ path: `/${cellPath.join('/')}`, ours: { after: 2 } }] } });
});

it('refuses a forged build switch without exposing unoffered array contents', async () => {
  const context = await worldWithEntity();
  const artifactPath = join(context.deps.config.gamesRoot, context.forkId, ids.build2);
  await mkdir(join(artifactPath, 'design'), { recursive: true });
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(context.doc));
  await writeFile(join(artifactPath, 'manifest.json'), JSON.stringify(manifest()));
  const after = { ...context.build, id: ids.build2, gitSha: 'e'.repeat(40), artifactPath };
  context.deps.db.insert(schema.builds).values(after).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: context.branch.id,
      baseRev: 2,
      leaseToken: 0,
      actor: forker.userId,
      kind: 'system',
      label: 'Reapply door',
      baseBuildId: after.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: context.build.id, to: after.id } }],
      patches: [
        { op: 'replace', path: ['globals', 'world.gravity'], value: 4 },
        {
          op: 'add',
          path: ['entities', entityId],
          value: { ...entity, props: { ...entity.props, items: [{ x: 2, secret: 'private-before-offer' }] } },
        },
      ],
      inverse: [],
    },
    after.id,
  );
  appendTransaction(context.deps.sqlite, {
    gameId: ids.game,
    branchId: ids.main,
    baseRev: 0,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Target door',
    baseBuildId: ids.build,
    commands: [],
    patches: [
      {
        op: 'add',
        path: ['entities', entityId],
        value: { ...entity, props: { x: 1, secret: 'target', items: [{ x: 1, secret: 'target' }] } },
      },
    ],
    inverse: [{ op: 'remove', path: ['entities', entityId] }],
  });
  const response = await context.offer({ fromRev: 3, toRev: 3 });
  expect(response.status).toBe(409);
  expect(JSON.stringify(await response.json())).not.toContain('private-before-offer');
});

it('omits unoffered array-bearing history when taking a build switch', async () => {
  const context = await worldWithEntity();
  const updatedEntity = {
    ...entity,
    props: { ...entity.props, items: [{ ...entity.props.items[0]!, x: 2 }] },
  };
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Earlier array edit',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'replace', path: ['entities', entityId, 'props', 'items', 0, 'x'], value: 2 }],
    inverse: [],
  });
  const artifactPath = join(context.deps.config.gamesRoot, context.forkId, ids.build2);
  await mkdir(join(artifactPath, 'design'), { recursive: true });
  await writeFile(join(artifactPath, 'design', 'design.json'), JSON.stringify(context.doc));
  await writeFile(join(artifactPath, 'manifest.json'), JSON.stringify(manifest()));
  const after = { ...context.build, id: ids.build2, gitSha: 'e'.repeat(40), artifactPath };
  context.deps.db.insert(schema.builds).values(after).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: context.branch.id,
      baseRev: 3,
      leaseToken: 0,
      actor: 'system:builder',
      kind: 'system',
      label: 'Change gravity',
      baseBuildId: after.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: context.build.id, to: after.id } }],
      patches: [
        { op: 'replace', path: ['globals', 'world.gravity'], value: 6 },
        { op: 'add', path: ['entities', entityId], value: updatedEntity },
      ],
      inverse: [],
    },
    after.id,
  );
  const offer = (await (await context.offer({ fromRev: 4, toRev: 4 })).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  expect(JSON.stringify(await taken.json())).not.toContain('private-before-offer');
});

it('refuses to widen an offered leaf removal into an entity deletion after a build switch', async () => {
  const context = await worldWithEntity();
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: context.branch.id,
    baseRev: 2,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Remove only x',
    baseBuildId: context.build.id,
    commands: [],
    patches: [{ op: 'remove', path: ['entities', entityId, 'props', 'x'] }],
    inverse: [],
  });
  const after = { ...context.build, id: ids.build2, gitSha: 'e'.repeat(40) };
  context.deps.db.insert(schema.builds).values(after).run();
  appendBuildSwitch(
    context.deps.sqlite,
    {
      gameId: context.forkId,
      branchId: context.branch.id,
      baseRev: 3,
      leaseToken: 0,
      actor: 'system:builder',
      kind: 'system',
      label: 'New build',
      baseBuildId: after.id,
      commands: [{ op: 'invoke', command: 'build.switch', args: { from: context.build.id, to: after.id } }],
      patches: [{ op: 'remove', path: ['entities', entityId] }],
      inverse: [],
    },
    after.id,
  );
  const end = { schemaVersion: 1, globals: {}, entities: {} };
  expect(() =>
    offerSideDelta(context.deps.sqlite, end, end, {
      branchId: context.branch.id,
      fromRev: 3,
      toRev: 4,
      baseBuildId: context.build.id,
      buildId: after.id,
    }),
  ).toThrow(UnsafeOfferDelta);
});

it('refuses a user-authored switch invoke that tries to hide an offered write', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const buildId = branch.latestBuildId!;
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Fake switch',
    baseBuildId: buildId,
    commands: [{ op: 'invoke', command: 'build.switch', args: { from: buildId, to: buildId } }],
    patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 2 }],
    inverse: [],
  });
  const end = { schemaVersion: 1, globals: { 'world.gravity': 2 }, entities: {} };
  expect(() =>
    offerSideDelta(context.deps.sqlite, end, end, {
      branchId: branch.id,
      fromRev: 2,
      toRev: 2,
      baseBuildId: buildId,
      buildId,
    }),
  ).toThrow(UnsafeOfferDelta);
});

it('refuses a plan whose target is missing a parent', () => {
  const target = { schemaVersion: 1, globals: {}, entities: {} };
  const change = { path: '/globals/settings/x', before: undefined, after: 2, txId: ids.tx1 };
  expect(() => assertOfferTargetSafe(target, { [change.path]: change })).toThrow(UnsafeOfferDelta);
});

it('refuses to create an invalid reserved-key path while narrowing an object', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Update settings',
    baseBuildId: branch.latestBuildId!,
    commands: [],
    patches: [{ op: 'replace', path: ['globals', 'settings'], value: { constructor: 2 } }],
    inverse: [],
  });
  const base = { schemaVersion: 1, globals: { settings: { constructor: 1 } }, entities: {} };
  const end = { schemaVersion: 1, globals: { settings: { constructor: 2 } }, entities: {} };
  expect(() =>
    offerSideDelta(context.deps.sqlite, base, end, {
      branchId: branch.id,
      fromRev: 2,
      toRev: 2,
      buildId: branch.latestBuildId!,
    }),
  ).toThrow(UnsafeOfferDelta);
});

it('refuses a nested array edit that could target a different item on main', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Change item',
    baseBuildId: branch.latestBuildId!,
    commands: [],
    patches: [{ op: 'replace', path: ['globals', 'items', 0, 'x'], value: 2 }],
    inverse: [],
  });
  const base = {
    schemaVersion: 1,
    globals: {
      items: [
        { id: 'a', x: 1 },
        { id: 'b', x: 1 },
      ],
    },
    entities: {},
  };
  const end = {
    schemaVersion: 1,
    globals: {
      items: [
        { id: 'a', x: 2 },
        { id: 'b', x: 1 },
      ],
    },
    entities: {},
  };
  expect(() =>
    offerSideDelta(context.deps.sqlite, base, end, {
      branchId: branch.id,
      fromRev: 2,
      toRev: 2,
      buildId: branch.latestBuildId!,
    }),
  ).toThrow(UnsafeOfferDelta);
});

it('refuses a broad array-bearing edit regardless of the private baseline', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Change settings',
    baseBuildId: branch.latestBuildId!,
    commands: [],
    patches: [{ op: 'replace', path: ['globals', 'settings'], value: { x: 2, items: [1, 2] } }],
    inverse: [],
  });
  const end = { schemaVersion: 1, globals: { settings: { x: 2, items: [1, 2] } }, entities: {} };
  for (const items of [
    [1, 2],
    [1, 3],
  ]) {
    const base = { schemaVersion: 1, globals: { settings: { x: 1, items } }, entities: {} };
    expect(() =>
      offerSideDelta(context.deps.sqlite, base, end, {
        branchId: branch.id,
        fromRev: 2,
        toRev: 2,
        buildId: branch.latestBuildId!,
      }),
    ).toThrow(UnsafeOfferDelta);
  }
});

it('previews and lands an offered field with an inherited object name', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Name a field',
    baseBuildId: branch.latestBuildId!,
    commands: [],
    patches: [{ op: 'add', path: ['globals', 'toString'], value: 'offered' }],
    inverse: [{ op: 'remove', path: ['globals', 'toString'] }],
  });
  const offer = (await (await context.offer({ fromRev: 2, toRev: 2 })).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const { plan } = (await taken.json()) as { plan: { id: string; targetBranchId: string } };
  const path = `/api/v1/games/${ids.game}/branches/${plan.targetBranchId}/merges/${plan.id}`;
  const headers = { ...asUser(ids.user), 'content-type': 'application/json' };
  expect(
    (
      await context.app.request(`${path}/resolve-all`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ resolution: 'ours' }),
      })
    ).status,
  ).toBe(200);
  expect((await context.app.request(`${path}/preview`, { method: 'POST', headers })).status).toBe(200);
  const lease = await context.app.request(`/api/v1/games/${ids.game}/branches/${plan.targetBranchId}/lease`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'source-merge-test' }),
  });
  const { token } = (await lease.json()) as { token: number };
  const landed = await context.app.request(`${path}/land`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'source-merge-test', token }),
  });
  expect(landed.status).toBe(200);
});
