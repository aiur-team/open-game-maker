import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CommitOp, ControlDecl, DesignDoc, GameManifest, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, vi } from 'vitest';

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
import { createIntent } from '../../../apps/web/src/features/editor/transactions.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { OperationContext } from '../../commit/src/ops/context.js';
import { executeOperation } from '../../commit/src/ops/registry.js';
import { gitRepository } from '../../commit/test/git-github.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { asUser, installUsers, INTERNAL_TOKEN, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';
import { browserFetch } from './saves-web-client.fixture.js';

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
export const manifest = {
  controls: [hearts, bats],
  view: 'topdown',
  palette: { categories: [], items: [{ prefab: 'bat', label: 'Bat', category: 'enemies' }] },
} as unknown as GameManifest;
export const FIRST_BAT = 'e_01BX5ZZKBKACTAV9WEVGEMMVR1';
const base: DesignDoc = {
  schemaVersion: 1,
  globals: { 'hero.hearts': 3 },
  entities: { [FIRST_BAT]: { id: FIRST_BAT, prefab: 'bat', level: 'topdown', origin: 'build', props: {} } },
};
export const [player, helper, stranger] = ['u-player', 'u-helper', 'u-stranger'];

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

async function openEditor() {
  const lease = await acquireLease(ids.game, 'main', 'browser');
  if (!lease.ok) throw new Error('no lease');
  return createEditorSession({
    sessionId: 'browser',
    leaseToken: lease.lease.token,
    snapshot: await getDesignSnapshot(ids.game, 'main'),
    api: {
      postTransaction: (body, signal) => postTransaction(ids.game, 'main', body, signal),
      getSnapshot: (signal) => getDesignSnapshot(ids.game, 'main', signal),
    },
  });
}

/** A released game open in the editor. */
export async function studio() {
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
  const session = await openEditor();
  const url = `/api/v1/games/${ids.game}`;
  const ask = (path: string, body: object, as: string = ids.user) =>
    app.request(url + path, {
      method: 'POST',
      headers: { ...asUser(as), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const rev = () => session.getState().headRev;
  /** What the dialog lists, and sends back when it is pressed. */
  const list = async () => {
    const response = await app.request(`${url}/publish-preview?buildId=${ids.build}`, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    const { rev, liveReleaseId, changelog } = (await response.json()) as {
      rev: number;
      liveReleaseId: string | null;
      changelog: Release['changelog'];
    };
    return { buildId: ids.build, rev, liveReleaseId, changelog };
  };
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
    list,
    async save() {
      const listed = await list();
      const response = await ask('/publish', listed);
      expect(response.status, await response.clone().text()).toBe(201);
      return { release: (await response.json()) as Release, listed: listed.changelog.items.map(({ text }) => text) };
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

export const heartsOf = ({ globals }: DesignDoc) => globals['hero.hearts'];
export const errorOf = async (response: Response) => ((await response.json()) as { error?: string }).error;

/** The same with the release check switched on. */
export async function checked() {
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
  const saveLater = async (summary?: string) => {
    const listed = await game.list();
    const changelog = summary ? { ...listed.changelog, summary } : listed.changelog;
    const response = await game.ask('/publish', { ...listed, changelog });
    expect(response.status, await response.clone().text()).toBe(202);
    expect(await response.json()).toEqual({ state: 'checking' });
  };
  return { ...game, verdict, saveLater };
}
