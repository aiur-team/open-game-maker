import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openDb, schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { promoteOffer } from '../src/forks/merge-gate.js';
import { checkedBuild, hideFromOwner, landDesign, ownerAccount, takenOffer } from './fork-merge-fixtures.js';
import { seedAccounts } from './helpers.js';
import { ids } from './release-fixtures.js';

it('does not promote before both the pinned design and code build finish', async () => {
  const context = await takenOffer();
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'working' });
  expect((await landDesign(context)).status).toBe(200);
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'working' });
  expect(remote).not.toHaveBeenCalled();
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});

it('promotes the checked staged build and design once, with the offer pins', async () => {
  const context = await takenOffer();
  const { buildId, sha } = await checkedBuild(context);
  const remote = vi.fn(async () => ({ ok: true as const, sha }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'promoted', sha });
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'promoted', sha });
  expect(remote).toHaveBeenCalledTimes(1);
  expect(
    context.deps.sqlite.prepare('SELECT head_rev, latest_build_id FROM branches WHERE id = ?').get(ids.main),
  ).toEqual({
    head_rev: 2,
    latest_build_id: buildId,
  });
});

it('refuses to promote a private source into a public repository', async () => {
  const context = await takenOffer(false, { source: 'private', target: 'public' });
  await checkedBuild(context);
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'private_source_public_target',
  });
  expect(remote).not.toHaveBeenCalled();
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});

it('allows a public source to be promoted into a public repository', async () => {
  const context = await takenOffer(false, { source: 'public', target: 'public' });
  const { sha } = await checkedBuild(context);
  const remote = vi.fn(async () => ({ ok: true as const, sha }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'promoted', sha });
  expect(remote).toHaveBeenCalledTimes(1);
});

it('refuses an unpublished design from a public source repository', async () => {
  const context = await takenOffer(false, { source: 'public', target: 'public', published: false });
  await checkedBuild(context);
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'private_source_public_target',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('refuses promotion when the fork owner hides it from the target owner', async () => {
  const context = await takenOffer();
  await checkedBuild(context);
  hideFromOwner(context);
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'source_access_revoked',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('fences access and recipient identity changes while a promotion is in flight', async () => {
  const context = await takenOffer();
  const { sha } = await checkedBuild(context);
  seedAccounts(context.deps, [ownerAccount]);
  context.deps.db
    .insert(schema.gameAccess)
    .values({
      gameId: context.forkId,
      email: ownerAccount.email,
      access: 'play',
      updatedBy: 'fork-owner',
      updatedAt: '2026-12-16T12:00:00.000Z',
    })
    .run();
  const remote = vi.fn(async () => {
    expect(() =>
      context.deps.sqlite.prepare("UPDATE game_access SET access = 'hide' WHERE game_id = ?").run(context.forkId),
    ).toThrow(/fork_promotion_in_progress/);
    expect(() => context.deps.sqlite.prepare('DELETE FROM game_access WHERE game_id = ?').run(context.forkId)).toThrow(
      /fork_promotion_in_progress/,
    );
    expect(() =>
      context.deps.sqlite
        .prepare(
          "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, 'another@example.test', 'hide', 'owner', 'now')",
        )
        .run(context.forkId),
    ).toThrow(/fork_promotion_in_progress/);
    expect(() =>
      context.deps.sqlite.prepare('UPDATE "user" SET email = ? WHERE id = ?').run('new@example.test', ids.user),
    ).toThrow(/fork_promotion_in_progress/);
    expect(() => context.deps.sqlite.prepare('DELETE FROM "user" WHERE id = ?').run(ids.user)).toThrow(
      /fork_promotion_in_progress/,
    );
    return { ok: true as const, sha };
  });
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'promoted', sha });
});

it('fences the published source revision while promotion is in flight', async () => {
  const context = await takenOffer(false, { source: 'public', target: 'public' });
  const { sha } = await checkedBuild(context);
  const remote = vi.fn(async () => {
    expect(() =>
      context.deps.sqlite.prepare('UPDATE games SET published_release_id = NULL WHERE id = ?').run(context.forkId),
    ).toThrow(/fork_promotion_in_progress/);
    expect(() =>
      context.deps.sqlite
        .prepare('UPDATE releases SET snapshot_id = ? WHERE id = ?')
        .run('offered-snapshot', 'offered-release'),
    ).toThrow(/fork_promotion_in_progress/);
    expect(() =>
      context.deps.sqlite.prepare('UPDATE override_snapshots SET head_rev = 2 WHERE id = ?').run('offered-snapshot'),
    ).toThrow(/fork_promotion_in_progress/);
    return { ok: true as const, sha };
  });
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({ status: 'promoted', sha });
});

it('rechecks source visibility before promoting into a public repository', async () => {
  const context = await takenOffer(false, { source: 'public', target: 'public' });
  await checkedBuild(context);
  context.deps.db
    .update(schema.games)
    .set({ repoVisibility: 'private' })
    .where(eq(schema.games.id, context.forkId))
    .run();
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'private_source_public_target',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('uses the tested build SHA alongside a different squashed staging commit', async () => {
  const context = await takenOffer();
  const { sha } = await checkedBuild(context);
  const stageSha = 'c'.repeat(40);
  context.deps.sqlite
    .prepare('UPDATE fork_merge_gates SET staging_git_sha = ? WHERE offer_id = ?')
    .run(stageSha, context.offer.id);
  const remote = vi.fn(async () => ({ ok: true as const, sha: stageSha }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'promoted',
    sha: stageSha,
  });
  expect(remote).toHaveBeenCalledWith(expect.objectContaining({ stageSha, testedSha: sha }));
});

it('does not promote if the offered source baseline changed', async () => {
  const context = await takenOffer();
  await checkedBuild(context);
  context.deps.sqlite
    .prepare('UPDATE fork_offers SET source_base_git_sha = ? WHERE id = ?')
    .run('f'.repeat(40), context.offer.id);
  const remote = vi.fn(async () => ({ ok: true as const, sha: 'a'.repeat(40) }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'source_changed',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('does not promote when the offered source baseline is unavailable', async () => {
  const context = await takenOffer();
  await checkedBuild(context);
  context.deps.sqlite
    .prepare('UPDATE fork_offers SET source_base_build_id = NULL, source_base_git_sha = NULL WHERE id = ?')
    .run(context.offer.id);
  context.deps.sqlite
    .prepare('UPDATE fork_merge_gates SET source_base_build_id = NULL, source_base_git_sha = NULL WHERE offer_id = ?')
    .run(context.offer.id);
  const remote = vi.fn(async () => ({ ok: true as const, sha: 'a'.repeat(40) }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'source_baseline_unavailable',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('does not promote if the offered revision range changed', async () => {
  const context = await takenOffer(true);
  await checkedBuild(context);
  context.deps.sqlite.prepare('UPDATE fork_offers SET from_rev = 2 WHERE id = ?').run(context.offer.id);
  const remote = vi.fn(async () => ({ ok: true as const, sha: 'a'.repeat(40) }));
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'source_changed',
  });
  expect(remote).not.toHaveBeenCalled();
});

it('does not promote a restricted staged build into a listed legacy game', async () => {
  const context = await takenOffer();
  const { buildId } = await checkedBuild(context);
  await writeFile(
    join(context.artifactPath, 'assets.lock.json'),
    JSON.stringify({
      assets: [{ id: 'private-art', rights: { redistribution: 'none', audience: 'private' } }],
    }),
  );
  context.deps.config.artifactReleaseGate = false;
  context.deps.db
    .update(schema.builds)
    .set({ artifactPath: context.artifactPath })
    .where(eq(schema.builds.id, buildId))
    .run();
  const remote = vi.fn();
  expect(await promoteOffer(context.deps, context.offer.id, remote)).toMatchObject({
    status: 'failed',
    reason: 'asset_rights',
  });
  expect(remote).not.toHaveBeenCalled();
  expect(context.deps.sqlite.prepare('SELECT head_rev FROM branches WHERE id = ?').get(ids.main)).toEqual({
    head_rev: 0,
  });
});

it('recovers a lost promotion response after reopening the database', async () => {
  const context = await takenOffer();
  const { buildId, sha } = await checkedBuild(context);
  let remoteHead = 'b'.repeat(40);
  const remote = vi.fn(async () => {
    if (remoteHead !== sha) {
      remoteHead = sha;
      throw new Error('response lost');
    }
    return { ok: true as const, sha };
  });
  await expect(promoteOffer(context.deps, context.offer.id, remote)).rejects.toThrow('response lost');
  expect(
    context.deps.sqlite.prepare('SELECT status FROM fork_merge_gates WHERE offer_id = ?').get(context.offer.id),
  ).toEqual({ status: 'promoting' });
  expect(() =>
    context.deps.sqlite.prepare('UPDATE games SET github_path = ? WHERE id = ?').run('games/moved', ids.game),
  ).toThrow(/fork_promotion_in_progress/);
  expect(() =>
    context.deps.sqlite.prepare('UPDATE games SET visibility = ? WHERE id = ?').run('private', ids.game),
  ).toThrow(/fork_promotion_in_progress/);
  expect(() => context.deps.sqlite.prepare('UPDATE branches SET head_rev = 7 WHERE id = ?').run(ids.main)).toThrow(
    /fork_promotion_in_progress/,
  );
  const databasePath = join(context.deps.config.gamesRoot, 'restart.sqlite');
  await context.deps.sqlite.backup(databasePath);
  context.deps.sqlite.close();
  const reopened = openDb(databasePath);
  try {
    expect(await promoteOffer({ ...context.deps, ...reopened }, context.offer.id, remote)).toMatchObject({
      status: 'promoted',
      sha,
    });
    expect(await promoteOffer({ ...context.deps, ...reopened }, context.offer.id, remote)).toMatchObject({
      status: 'promoted',
      sha,
    });
    expect(remote).toHaveBeenCalledTimes(2);
    expect(
      reopened.sqlite.prepare('SELECT head_rev, latest_build_id FROM branches WHERE id = ?').get(ids.main),
    ).toEqual({ head_rev: 2, latest_build_id: buildId });
  } finally {
    reopened.sqlite.close();
  }
});
