import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import * as forkSha from '../src/branches/fork-sha.js';
import { appendTransaction } from '../src/design/store.js';
import { offeredWorld } from './forks-offer-fixtures.js';
import { ids } from './release-fixtures.js';

it('refuses a target that moves while its source commit is resolved', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let started!: () => void;
  let finish!: () => void;
  const resolving = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  const spy = vi.spyOn(forkSha, 'forkGitShaFor').mockImplementation(async () => {
    started();
    await gate;
    return undefined;
  });
  try {
    const pending = context.decide(offer.id, 'take');
    await resolving;
    appendTransaction(context.deps.sqlite, {
      gameId: ids.game,
      branchId: ids.main,
      baseRev: 0,
      leaseToken: 0,
      actor: ids.user,
      kind: 'system',
      label: 'Target moved',
      baseBuildId: ids.build,
      commands: [],
      patches: [],
      inverse: [],
    });
    finish();
    const response = await pending;
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'offer_target_changed' });
    expect(
      context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all(),
    ).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

it('refuses a target repository rebind while its source commit is resolved', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let started!: () => void;
  let finish!: () => void;
  const resolving = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  const spy = vi.spyOn(forkSha, 'forkGitShaFor').mockImplementation(async () => {
    started();
    await gate;
    return 'a'.repeat(40);
  });
  try {
    const pending = context.decide(offer.id, 'take');
    await resolving;
    context.deps.db.update(schema.games).set({ githubPath: 'a-new-folder' }).where(eq(schema.games.id, ids.game)).run();
    finish();
    const response = await pending;
    expect(response.status).toBe(409);
    expect(
      context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all(),
    ).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

it('refuses a source repository rebind while its target commit is resolved', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  let started!: () => void;
  let finish!: () => void;
  const resolving = new Promise<void>((resolve) => (started = resolve));
  const gate = new Promise<void>((resolve) => (finish = resolve));
  const spy = vi.spyOn(forkSha, 'forkGitShaFor').mockImplementation(async () => {
    started();
    await gate;
    return 'a'.repeat(40);
  });
  try {
    const pending = context.decide(offer.id, 'take');
    await resolving;
    context.deps.db
      .update(schema.games)
      .set({ githubPath: 'games/other' })
      .where(eq(schema.games.id, context.forkId))
      .run();
    finish();
    const response = await pending;
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'offer_source_changed' });
    expect(
      context.deps.db.select().from(schema.branches).where(eq(schema.branches.gameId, ids.game)).all(),
    ).toHaveLength(1);
  } finally {
    spy.mockRestore();
  }
});

it('refuses a source repository rebind between offering and taking', async () => {
  const context = await offeredWorld();
  const offer = (await (await context.offer()).json()) as { id: string };
  context.deps.db
    .update(schema.games)
    .set({ githubPath: 'games/other' })
    .where(eq(schema.games.id, context.forkId))
    .run();
  const response = await context.decide(offer.id, 'take');
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'offer_source_changed' });
});
