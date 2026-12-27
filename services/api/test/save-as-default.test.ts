import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CommitOp, ControlDecl, DesignDoc, GameManifest, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

// The editor's own session, comparison and reset, run against this app.
import {
  acquireLease,
  getDesignSnapshot,
  getEditorBaseline,
  postTransaction,
} from '../../../apps/web/src/features/editor/api.js';
import { defaultsOf } from '../../../apps/web/src/features/editor/defaults-of.js';
import { panelChanges } from '../../../apps/web/src/features/editor/panel-changes.js';
import { revertPanel } from '../../../apps/web/src/features/editor/panel-revert.js';
import { createEditorSession } from '../../../apps/web/src/features/editor/session.js';
import {
  createEntityIntent,
  createIntent,
  deleteEntityIntent,
  placedEntity,
} from '../../../apps/web/src/features/editor/transactions.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { OperationContext } from '../../commit/src/ops/context.js';
import { executeOperation } from '../../commit/src/ops/registry.js';
import { gitRepository } from '../../commit/test/git-github.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';
import { browserFetch } from './saves-web-client.fixture.js';

vi.mock('../../../apps/web/src/lib/sound', () => ({ cue: () => undefined }));

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
});

const hearts: ControlDecl = {
  id: 'hero.hearts',
  label: 'Hearts',
  scope: 'global',
  path: '/globals/hero.hearts',
  widget: { kind: 'slider', min: 0, max: 20 },
  default: 3,
};
const bats: ControlDecl = {
  id: 'bat.count',
  label: 'Bats',
  scope: 'prefab',
  path: '/props/bat.count',
  widget: { kind: 'count', min: 0, max: 9, semantics: 'instances', prefab: 'bat' },
  default: 0,
};
const manifest = {
  controls: [hearts, bats],
  view: 'topdown',
  palette: { categories: [], items: [{ prefab: 'bat', label: 'Bat', category: 'enemies' }] },
} as unknown as GameManifest;
const FIRST_BAT = 'e_01BX5ZZKBKACTAV9WEVGEMMVR1';
const base: DesignDoc = {
  schemaVersion: 1,
  globals: { 'hero.hearts': 3 },
  entities: { [FIRST_BAT]: { id: FIRST_BAT, prefab: 'bat', level: 'topdown', origin: 'build', props: {} } },
};
const [player, helper, stranger] = ['u-player', 'u-helper', 'u-stranger'];

/** The game's real repository, written by the commit service's own operations. */
function repository() {
  const directory = testTempDir('ogm-save-as-default-');
  const repo = gitRepository(directory);
  const write = (message: string, files: Record<string, string>) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(directory, path, '..'), { recursive: true });
      writeFileSync(join(directory, path), content);
    }
    repo.git(['add', '--all']);
    repo.git(['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', message]);
    return repo.git(['rev-parse', 'HEAD']);
  };
  repo.git(['init', '-q', '-b', 'main']);
  const gitSha = write('Build', {
    'games/castle-game/game.js': 'one',
    'games/castle-game/design/design.json': JSON.stringify(base),
  });
  const context = {
    app: {
      forOwner: async () => ({ accountType: 'User', request: repo.request }),
      identity: async () => ({ name: 'Bot', email: 'bot@example.invalid' }),
    },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    repos: {
      resolve: async () => ({
        ...{ owner: 'studio', name: 'games', visibility: 'private', path: 'games/castle-game', slug: 'castle-game' },
      }),
    },
  } as unknown as OperationContext;
  const commit = (op: CommitOp) => executeOperation(op as Parameters<typeof executeOperation>[0], context);
  return { repo, write, gitSha, commit };
}

/** A released game open in the editor. */
async function studio() {
  const { deps, source, commit } = setup();
  const { repo, write, gitSha, commit: execute } = repository();
  commit.mockImplementation(execute);
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  insertBuild(deps, source);
  deps.db.update(schema.builds).set({ gitSha }).run();
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  source.set(ids.game, ids.build, base, manifest);
  const user = { kind: 'user', platformRole: 'none' } as const;
  installUsers(deps, [
    { ...user, userId: player, email: 'player@example.test', capability: 'player' },
    { ...user, userId: helper, email: 'helper@example.test', capability: 'creator' },
    { ...user, userId: stranger, email: 'stranger@example.test', capability: 'creator' },
  ]);
  const { app } = await makeApp(deps);
  getDesignRuntime(deps).source = source;
  vi.stubGlobal('fetch', browserFetch(app, ids.user));
  const lease = await acquireLease(ids.game, 'main', 'browser');
  if (!lease.ok) throw new Error('no lease');
  const session = createEditorSession({
    sessionId: 'browser',
    leaseToken: lease.lease.token,
    snapshot: await getDesignSnapshot(ids.game, 'main'),
    api: {
      postTransaction: (body, signal) => postTransaction(ids.game, 'main', body, signal),
      getSnapshot: (signal) => getDesignSnapshot(ids.game, 'main', signal),
    },
  });
  const url = `/api/v1/games/${ids.game}`;
  const ask = (path: string, body: object, as: string = ids.user) =>
    app.request(url + path, {
      method: 'POST',
      headers: { ...asUser(as), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const rev = () => session.getState().headRev;
  const state = async () => {
    const { doc } = session.getState();
    const baseline = await getEditorBaseline(ids.game, 'main');
    const saved = defaultsOf(baseline, base);
    const { changed } = panelChanges({
      controls: manifest.controls!,
      doc,
      shipped: saved.defaults!,
      propertyBaseline: saved.propertyDefaults,
      overrideKeys: saved.overrides,
      liveKeys: saved.liveKeys,
      selectedIds: [],
    });
    return { baseline, saved, changed };
  };
  const studio = {
    ...{ deps, app, commit, repo, write, session, ask, rev },
    draft: () => session.getState().doc,
    set: (value: number) =>
      session
        .getState()
        .submit(
          createIntent(
            session.getState().doc,
            [{ op: 'set', control: 'hero.hearts', targets: 'global', value }],
            'Hearts',
          ),
        ),
    /** What the panel marks as changed, by control. */
    changed: async () => (await state()).changed.map(({ context }) => context.control.id),
    baseline: async () => (await state()).baseline,
    async reset() {
      const { changed, saved } = await state();
      await revertPanel(session.getState(), changed, saved.liveKeys && saved.defaults);
      expect(session.getState().saved).toBe('saved');
      expect(session.getState().error).toBeUndefined();
    },
    /** The press on Save as default: publishes exactly what its list shows. */
    async save() {
      const preview = await app.request(`${url}/publish-preview?buildId=${ids.build}`, { headers: asUser(ids.user) });
      expect(preview.status).toBe(200);
      const list = (await preview.json()) as { rev: number; changelog: Release['changelog'] };
      const response = await ask('/publish', { buildId: ids.build, rev: list.rev, changelog: list.changelog });
      expect(response.status, await response.clone().text()).toBe(201);
      return { release: (await response.json()) as Release, listed: list.changelog.items.map(({ text }) => text) };
    },
    async rollback({ id }: Release) {
      const response = await ask('/rollback', { releaseId: id });
      expect(response.status, await response.clone().text()).toBe(201);
    },
    /** What a player gets, asking as the play page does. */
    async played() {
      const response = await app.request(`${url}/branches/main/design`, { headers: asUser(player) });
      expect(response.status).toBe(200);
      return ((await response.json()) as { doc: DesignDoc }).doc;
    },
    /** The game's own design file, on main of its repository. */
    file: () => JSON.parse(repo.git(['show', 'main:games/castle-game/design/design.json'])) as DesignDoc,
    main: () => repo.git(['rev-parse', 'main']),
    releases: () => deps.db.select().from(schema.releases).all(),
  };
  return studio;
}

const heartsOf = ({ globals }: DesignDoc) => globals['hero.hearts'];
const errorOf = async (response: Response) => ((await response.json()) as { error?: string }).error;

it('gives players a changed value on the same build, and writes it into the game', async () => {
  const game = await studio();
  const { release: first } = await game.save();
  await game.set(5);
  expect(await game.changed()).toEqual(['hero.hearts']);

  const { release, listed } = await game.save();

  expect(listed).toEqual(['Hearts']);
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
  const { releaseRuntimeFor } = await import('../src/releases/routes.js');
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

it('lets a person with edit access save, and nobody without', async () => {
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
  expect(game.commit).not.toHaveBeenCalled();
  expect((await game.ask('/publish', body, helper)).status).toBe(201);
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
  expect((await game.save()).listed).toEqual(['Hearts']);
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

async function checked() {
  const game = await studio();
  await game.save();
  game.deps.config.artifactReleaseGate = true;
  game.deps.config.gameReleaseCheck = true;
  const verdict = async (designRev: number, result = 'passed') => {
    const response = await game.app.request(`/internal/operator/games/castle-game/builds/${ids.build}/release-check`, {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify({ result, designRev }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return ((await response.json()) as { publishResult: string }).publishResult;
  };
  const saveLater = async () => {
    const response = await game.ask('/publish', { buildId: ids.build, rev: game.rev() });
    expect(response.status, await response.clone().text()).toBe(202);
    expect(await response.json()).toEqual({ state: 'checking' });
  };
  return { ...game, verdict, saveLater };
}

it('makes the version by itself once the release check has passed', async () => {
  const game = await checked();
  await game.set(5);
  await game.saveLater();
  await game.saveLater();
  expect(heartsOf(await game.played())).toBe(3);

  expect(await game.verdict(game.rev())).toBe('published');

  expect(game.releases()).toHaveLength(2);
  expect([heartsOf(await game.played()), heartsOf(game.file())]).toEqual([5, 5]);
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
