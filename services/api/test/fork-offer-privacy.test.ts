import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { UnsafeOfferDelta, offerSideDelta } from '../src/branches/offer-delta.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { forker, manifest, offeredWorld } from './forks-offer-fixtures.js';

it('keeps an explicitly offered scalar even when it matches the private baseline', async () => {
  for (const prior of [1, 2]) {
    const context = await offeredWorld();
    context.gravity(2, prior);
    context.gravity(3, 2);
    const offer = (await (await context.offer({ fromRev: 3, toRev: 3 })).json()) as { id: string };
    const taken = await context.decide(offer.id, 'take');
    expect(taken.status).toBe(201);
    expect(await taken.json()).toMatchObject({
      plan: { conflicts: [{ path: '/globals/world.gravity', ours: { after: 2 }, theirs: { after: 9.8 } }] },
    });
  }
});

it('refuses a broad object write independently of the private baseline', async () => {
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
    patches: [{ op: 'replace', path: ['globals', 'settings'], value: { a: 2, b: 2 } }],
    inverse: [],
  });
  const end = { schemaVersion: 1, globals: { settings: { a: 2, b: 2 } }, entities: {} };
  for (const a of [1, 2, [1]]) {
    const base = { schemaVersion: 1, globals: { settings: { a, b: 1 } }, entities: {} };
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

it('does not reveal whether a removed private parent was an array', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  appendTransaction(context.deps.sqlite, {
    gameId: context.forkId,
    branchId: branch.id,
    baseRev: 1,
    leaseToken: 0,
    actor: forker.userId,
    kind: 'system',
    label: 'Remove settings',
    baseBuildId: branch.latestBuildId!,
    commands: [],
    patches: [
      { op: 'replace', path: ['globals', 'settings', '0', 'x'], value: 2 },
      { op: 'remove', path: ['globals', 'settings'] },
    ],
    inverse: [],
  });
  const end = { schemaVersion: 1, globals: {}, entities: {} };
  const options = { branchId: branch.id, fromRev: 2, toRev: 2, buildId: branch.latestBuildId! };
  const objectBase = { schemaVersion: 1, globals: { settings: { '0': { x: 1 } } }, entities: {} };
  const arrayBase = { schemaVersion: 1, globals: { settings: [{ x: 1 }] }, entities: {} };
  expect(offerSideDelta(context.deps.sqlite, objectBase, end, options)).toEqual(
    offerSideDelta(context.deps.sqlite, arrayBase, end, options),
  );
});

it('does not expose source-only controls in an offered conflict', async () => {
  const context = await offeredWorld();
  const branch = resolveBranch(context.deps.sqlite, context.forkId, 'main');
  const privateControl = {
    id: 'private.control',
    label: 'Private',
    scope: 'global',
    path: '/globals/world.gravity',
    widget: { kind: 'count', min: 0, max: 20, semantics: 'param' },
    default: 4,
  };
  const artifact = join(context.deps.config.gamesRoot, context.forkId, branch.latestBuildId!);
  await unlink(artifact);
  await mkdir(join(artifact, 'design'), { recursive: true });
  await writeFile(join(artifact, 'design', 'design.json'), JSON.stringify(context.doc));
  await writeFile(join(artifact, 'manifest.json'), JSON.stringify({ ...manifest(), controls: [privateControl] }));
  const offer = (await (await context.offer()).json()) as { id: string };
  const taken = await context.decide(offer.id, 'take');
  expect(taken.status).toBe(201);
  const result = await taken.json();
  expect(JSON.stringify(result)).not.toContain('private.control');
  expect(result).toMatchObject({ plan: { conflicts: [{ kind: 'both_changed', path: '/globals/world.gravity' }] } });
});
