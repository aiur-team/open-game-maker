import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DesignDoc } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { fork, snapshotId, world } from './forks-fixtures.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';

/* A value, a thing and a removed thing that were changed since the build are in the release's snapshot alone (#5296). */
it('starts a copy with the design that was released, not with that of its build', async () => {
  const context = await world();
  const [lampId, rockId] = ['ent_0000000000000000000000000A', 'ent_0000000000000000000000000B'];
  const rock = { id: rockId, origin: 'build', prefab: 'rock', level: 'l_one', props: {} };
  const built = { ...context.doc, entities: { [rockId]: rock } };
  await writeFile(join(context.artifactPath, 'design', 'design.json'), JSON.stringify(built));
  const txId = 'tx_0000000000000000000000000A';
  const gravity = { controlId: 'world.gravity', targetId: 'global', value: 7, baseValueAtEdit: null, txId, rev: 1 };
  const entry = { ...gravity, key: 'world.gravity@global', status: 'carried' };
  const lamp = { kind: 'create', entityId: lampId, parent: 'l_one', prefab: 'lamp', props: { glow: 2 }, txId };
  const removed = { kind: 'delete', entityId: rockId, txId };
  context.deps.db
    .update(schema.overrideSnapshots)
    .set({
      sha256: sha256Canonical({
        entries: { [entry.key]: entry },
        entityOps: { [lampId]: lamp, [rockId]: removed },
      }),
      entriesJson: JSON.stringify([entry]),
      entityOpsJson: JSON.stringify([lamp, removed]),
    })
    .where(eq(schema.overrideSnapshots.id, snapshotId))
    .run();
  const copied = await fork(context.app);
  expect(copied.status, await copied.clone().text()).toBe(201);
  const { game } = (await copied.json()) as { game: { id: string } };
  const response = await context.app.request(`/api/v1/games/${game.id}/branches/main/design`, {
    headers: asUser(ids.user),
  });
  const { rev, doc } = (await response.json()) as { rev: number; doc: DesignDoc };
  expect(doc.globals).toEqual({ ...context.doc.globals, 'world.gravity': 7 });
  expect(doc.entities).toEqual({
    [lampId]: expect.objectContaining({ prefab: 'lamp', level: 'l_one', props: { glow: 2 } }),
  });
  /* Nothing of it is a change of the copy's maker, for an offer or the next build to carry. */
  expect(rev).toBe(0);
});
