import type { Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { getDesignSnapshot } from '../../../apps/web/src/features/editor/api.js';
import {
  createEntityIntent,
  createIntent,
  deleteEntityIntent,
  placedEntity,
} from '../../../apps/web/src/features/editor/transactions.js';
import { CommitUnavailable } from '../src/releases/commit-client.js';
import { recordReleasePass } from '../src/releases/release-check-store.js';
import { releaseRuntimeFor } from '../src/releases/routes.js';
import { asUser } from './helpers.js';
import { ids } from './release-fixtures.js';
import {
  checked,
  errorOf,
  FIRST_BAT,
  heartsOf,
  helper,
  manifest,
  player,
  stranger,
  studio,
} from './save-as-default-fixture.js';

// Its sounds need a browser.
vi.mock('../../../apps/web/src/lib/sound', () => ({ cue: () => undefined }));
vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
});

it('gives players a changed value on the same build, and writes it into the game', async () => {
  const game = await studio();
  const { release: first } = await game.save();
  await game.set(5);
  expect(await game.changed()).toEqual(['hero.hearts']);

  const { release, listed } = await game.save();

  expect(listed).toEqual(['Hearts: 3 → 5']);
  expect(release).toMatchObject({ buildId: first.buildId, kind: 'publish' });
  expect(first.version.split('.').slice(0, 2)).toEqual(release.version.split('.').slice(0, 2));
  expect(release.version).not.toBe(first.version);
  expect(heartsOf(await game.played())).toBe(5);
  expect(heartsOf(game.file())).toBe(5);
  expect(game.deps.db.select().from(schema.jobs).all()).toEqual([]);
  // Otherwise people would press Save again and again.
  expect(await game.changed()).toEqual([]);
  expect((await game.baseline()).live).toMatchObject({
    releaseId: release.id,
    version: release.version,
    keys: ['hero.hearts@global'],
  });
});

it('gives every player the layout of the controls that the maker saved, in a game that declares none', async () => {
  const game = await studio();
  await game.save();
  const layout = { version: 1, portrait: { 'button:attack': { x: 0.4, y: 0.7 } } };
  const command = { op: 'set', control: 'host.controller', targets: 'global', value: layout } as const;
  await game.session.getState().submit(createIntent(game.draft(), [command], 'Controls'));
  expect(game.session.getState().error).toBeUndefined();

  const { listed } = await game.save();

  expect(listed).toEqual(['Controls']);
  expect((await game.played()).globals['host.controller']).toEqual(layout);
  expect(game.file().globals['host.controller']).toEqual(layout);
  expect(game.deps.db.select().from(schema.jobs).all()).toEqual([]);

  const broken = { ...command, value: { version: 2 } };
  await game.session.getState().submit(createIntent(game.draft(), [broken], 'Controls'));
  expect(game.session.getState().error).toBeDefined();
});

it('resets to the value players have, not to the build’s', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  await game.save();
  await game.set(8);
  expect(await game.changed()).toEqual(['hero.hearts']);

  await game.reset();

  expect(heartsOf(game.draft())).toBe(5);
  expect(await game.changed()).toEqual([]);
  await game.session.getState().undo();
  expect(heartsOf(game.draft())).toBe(8);
});

it('resets how many things there are to what players have', async () => {
  const game = await studio();
  await game.save();
  const place = async () => {
    const entity = placedEntity(manifest, 'bat', { position: [1, 0, 0] });
    await game.session.getState().submit(createEntityIntent(game.draft(), entity, 'Placed bat'));
    return entity.id;
  };
  const remove = (id: string) => game.session.getState().submit(deleteEntityIntent(game.draft(), id, 'Removed bat'));
  const second = await place();
  await remove(FIRST_BAT);
  await game.save();
  expect(await game.changed()).toEqual([]);
  const players = await game.played();
  expect(Object.keys(players.entities)).toEqual([second]);

  await place();
  await remove(second);
  await game.set(8);
  expect((await game.changed()).sort()).toEqual(['bat.count', 'hero.hearts']);
  await game.reset();

  expect(game.draft()).toEqual(players);
  expect(await game.changed()).toEqual([]);
  expect((await getDesignSnapshot(ids.game, 'main')).doc).toEqual(players);
});

it('publishes nothing when the design is no longer the one on the list', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  const shown = game.rev();
  await game.set(6);
  const main = game.main();
  game.commit.mockClear();

  for (const rev of [shown, shown + 5]) {
    const response = await game.ask('/publish', { buildId: ids.build, rev });
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe('design_superseded');
  }

  expect(game.commit).not.toHaveBeenCalled();
  expect(game.main()).toBe(main);
  expect(game.releases()).toHaveLength(1);
  expect(heartsOf(await game.played())).toBe(3);
});

it('publishes nothing when the design changes while the publish waits for its turn', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  // The rights check runs before the publish takes its turn.
  vi.mocked(releaseRuntimeFor(game.deps).checkRights).mockImplementationOnce(async () => {
    await game.set(6);
    return [];
  });
  game.commit.mockClear();

  const response = await game.ask('/publish', { buildId: ids.build, rev: game.rev() });

  expect(response.status).toBe(409);
  expect(await errorOf(response)).toBe('design_superseded');
  expect(game.commit).not.toHaveBeenCalled();
  expect(heartsOf(await game.played())).toBe(3);
});

it('never puts players back on an older build than the newest', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  game.deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).run();
  game.commit.mockClear();

  const response = await game.ask('/publish', { buildId: ids.build, rev: game.rev() });

  expect(response.status).toBe(409);
  expect(await errorOf(response)).toBe('build_superseded');
  expect(game.commit).not.toHaveBeenCalled();
});

it('makes one version of two presses', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  const press = () => game.ask('/publish', { buildId: ids.build, rev: game.rev() });

  const statuses = (await Promise.all([press(), press()])).map(({ status }) => status);

  expect(statuses.sort()).toEqual([201, 409]);
  expect(game.releases()).toHaveLength(2);
});

it('makes one version when the answer got lost and the person presses again', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  const listed = await game.list();
  expect((await game.ask('/publish', listed)).status).toBe(201);

  const again = await game.ask('/publish', listed);

  expect(again.status).toBe(409);
  expect(await errorOf(again)).toBe('pointer_moved');
  expect(game.releases()).toHaveLength(2);
});

it('does not undo a rollback that came after the list', async () => {
  const game = await studio();
  const { release: three } = await game.save();
  await game.set(5);
  await game.save();
  await game.session
    .getState()
    .submit(createEntityIntent(game.draft(), placedEntity(manifest, 'bat', { position: [1, 0, 0] }), 'Placed bat'));
  // It says nothing of the hearts, which players have at this moment.
  const listed = await game.list();
  expect(listed.changelog.items.map(({ text }) => text)).toEqual(['Placed Bat']);
  await game.rollback(three);
  game.commit.mockClear();

  const response = await game.ask('/publish', listed);

  expect(response.status).toBe(409);
  expect(await errorOf(response)).toBe('pointer_moved');
  expect(game.commit).not.toHaveBeenCalled();
  expect(heartsOf(await game.played())).toBe(3);
  expect((await game.list()).changelog.items.map(({ text }) => text)).toEqual(['Hearts: 3 → 5', 'Placed Bat']);
});

it.each([
  ['the same change', undefined, 5],
  ['another one', 8, 8],
])('saves %s after a publish that broke off and a rollback', async (_what, change, expected) => {
  const game = await studio();
  const { release: three } = await game.save();
  await game.set(5);
  const listed = await game.list();
  const execute = game.commit.getMockImplementation()!;
  game.commit.mockImplementation(async (op) => {
    if (op.kind === 'release') throw new CommitUnavailable();
    return execute(op);
  });
  expect((await game.ask('/publish', listed)).status).toBe(502);
  game.commit.mockImplementation(execute);
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([3, 5]);
  await game.rollback(three);

  if (change) await game.set(change);
  await game.save();
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([expected, expected]);
  await game.set(9);
  await game.save();
  expect(heartsOf(game.file())).toBe(9);
});

it('lets the owner save, and nobody else', async () => {
  const game = await studio();
  await game.save();
  await game.set(5);
  const at = new Date();
  const person = { emailVerified: true, createdAt: at, updatedAt: at };
  for (const id of [player, helper, stranger])
    game.deps.db
      .insert(schema.user)
      .values({ ...person, id, name: id, email: `${id.slice(2)}@example.test` })
      .run();
  const grant = { gameId: ids.game, updatedBy: ids.user, updatedAt: new Date().toISOString() };
  game.deps.db
    .insert(schema.gameAccess)
    .values([
      { ...grant, email: 'helper@example.test', access: 'edit' },
      { ...grant, email: 'player@example.test', access: 'edit' },
      { ...grant, email: 'stranger@example.test', access: 'play' },
    ])
    .run();
  const body = { buildId: ids.build, rev: game.rev() };
  game.commit.mockClear();

  for (const user of [player, stranger]) {
    expect((await game.ask('/publish', body, user)).status, user).toBe(403);
    const baseline = await game.app.request(`/api/v1/games/${ids.game}/branches/main/editor/baseline`, {
      headers: asUser(user),
    });
    expect(baseline.status, user).toBe(403);
  }
  // Edit access is not enough: a save gives players a new version.
  expect((await game.ask('/publish', body, helper)).status).toBe(403);
  expect(game.commit).not.toHaveBeenCalled();
  expect((await game.ask('/publish', body)).status).toBe(201);
  expect(heartsOf(await game.played())).toBe(5);
});

it('keeps the draft when the game’s files have changed since the build', async () => {
  const game = await studio();
  await game.save();
  const next = game.write('Add rain', { 'games/castle-game/game.js': 'two' });
  await game.set(5);

  const response = await game.ask('/publish', { buildId: ids.build, rev: game.rev() });

  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ verdict: { reasons: [{ detail: 'game changed since the build' }] } });
  expect(game.main()).toBe(next);
  expect(heartsOf(await game.played())).toBe(3);
  expect(heartsOf(game.draft())).toBe(5);
  expect(await game.changed()).toEqual(['hero.hearts']);
});

it('leaves the draft alone in a rollback, and saves again from there', async () => {
  const game = await studio();
  const { release: three } = await game.save();
  await game.set(5);
  const { release: five } = await game.save();

  await game.rollback(three);
  expect([heartsOf(await game.played()), heartsOf(game.draft()), heartsOf(game.file())]).toEqual([3, 5, 3]);
  expect(await game.changed()).toEqual(['hero.hearts']);

  // The same change once more: listed again, and in the game's files again.
  expect((await game.save()).listed).toEqual(['Hearts: 3 → 5']);
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([5, 5]);

  // Another one, right after a rollback. It used to be refused until the next build.
  await game.rollback(three);
  await game.set(8);
  await game.save();
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([8, 8]);
  await game.set(9);
  await game.save();
  expect(heartsOf(game.file())).toBe(9);

  // Back to a value that a rollback has just restored, so no file differs.
  await game.rollback(five);
  await game.set(5);
  await game.save();
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([5, 5]);
  await game.set(3);
  await game.save();
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([3, 3]);
  expect(await game.changed()).toEqual([]);
});

it('has no version to compare with before the first publish', async () => {
  const game = await studio();
  await game.set(5);
  expect(await game.baseline()).toMatchObject({ buildId: ids.build, released: false, live: null });
  await game.reset();
  expect(heartsOf(game.draft())).toBe(3);
});

it('makes the version by itself once the release check has passed', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  await game.saveLater('Tougher hero');
  expect(heartsOf(await game.played())).toBe(3);

  expect(await game.verdict(game.rev())).toBe('published');

  expect(game.releases()).toHaveLength(2);
  expect(game.releases()[1]).toMatchObject({ publishedBy: ids.user });
  expect(JSON.parse(game.releases()[1]!.changelogJson)).toMatchObject({ summary: 'Tougher hero' });
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([5, 5]);
});

it('does not undo a rollback with a save that was waiting for its check', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  await game.verdict(game.rev());
  await game.set(6);
  await game.saveLater();
  await game.rollback(game.releases()[0]! as unknown as Release);

  expect(await game.verdict(game.rev())).toBe('skipped');

  expect(heartsOf(await game.played())).toBe(3);
});

it('finishes the version that was on screen when somebody changes the draft meanwhile', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  // The person presses again once the check has passed, before the check's own publish came.
  recordReleasePass(game.deps, ids.build, game.rev());
  const listed = await game.list();
  const execute = game.commit.getMockImplementation()!;
  game.commit.mockImplementationOnce(async (op) => {
    await game.set(6);
    // This one makes the build wait for a check again.
    await game.saveLater();
    return execute(op);
  });

  // By now the game's files have the value, so a refusal would leave them ahead of what players have.
  expect((await game.ask('/publish', listed)).status).toBe(201);

  expect([heartsOf(await game.played()), heartsOf(game.file()), heartsOf(game.draft())]).toEqual([5, 5, 6]);
});

it('does not give players what was changed after the save, while that waited for its check', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  await game.set(20);

  expect(await game.verdict(game.rev())).toBe('skipped');

  expect(game.releases()).toHaveLength(1);
  expect(heartsOf(await game.played())).toBe(3);
});

it('publishes nothing after a failed check, and the version players have stays', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  expect(await game.verdict(game.rev(), 'failed')).toBe('failed');
  const again = await game.ask('/publish', { buildId: ids.build, rev: game.rev() });
  expect(again.status).toBe(409);
  expect(await errorOf(again)).toBe('release_check_failed');
  expect(heartsOf(await game.played())).toBe(3);
});
